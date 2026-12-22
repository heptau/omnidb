package main

import (
	"database/sql"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"

	"omnidb-server/i18n"
)

// Passkey (WebAuthn / FIDO2) sign-in for the multi-user server. See
// plans/passkeys.md for the design. Server mode only: in desktop app mode
// (appToken != "") the automatic sign-in stays and every endpoint here answers
// with the same "disabled" result handleSignIn gives.

const passkeyTableDDL = `
CREATE TABLE IF NOT EXISTS "OmniDB_app_passkey" (
	"id" integer NOT NULL PRIMARY KEY AUTOINCREMENT,
	"user_id" integer NOT NULL REFERENCES "auth_user" ("id") ON DELETE CASCADE,
	"credential_id" blob NOT NULL UNIQUE,
	"public_key" blob NOT NULL,
	"sign_count" integer NOT NULL DEFAULT 0,
	"flags" integer NOT NULL DEFAULT 0,
	"transports" text,
	"aaguid" blob,
	"name" text,
	"created_at" text NOT NULL,
	"last_used_at" text
);
CREATE INDEX IF NOT EXISTS "OmniDB_app_passkey_user_id" ON "OmniDB_app_passkey" ("user_id");`

const (
	passkeyChallengeTTL  = 5 * time.Minute
	passkeyMaxChallenges = 10000
	passkeyMaxNameRunes  = 64
	// passkeyRequiredResult is the sign-in envelope's v_data when a correct
	// password was refused because the account must use a passkey (-1 is bad
	// credentials, -2 is app mode).
	passkeyRequiredResult = -3
)

// publicURL is the optional --public-url override for the relying party
// (see passkeyRelyingParty). Set once at startup.
var publicURL string

// publicURLFlag returns the value of --public-url (either "--public-url URL"
// or "--public-url=URL"), or "".
func publicURLFlag(args []string) string {
	for i, a := range args {
		if a == "--public-url" && i+1 < len(args) {
			return args[i+1]
		}
		if v, ok := strings.CutPrefix(a, "--public-url="); ok {
			return v
		}
	}
	return ""
}

// normalizePublicURL validates a --public-url value and reduces it to its
// origin (scheme://host[:port]).
func normalizePublicURL(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" {
		return "", fmt.Errorf("--public-url must look like https://omnidb.example.com, got %q", raw)
	}
	return u.Scheme + "://" + u.Host, nil
}

// passkeyRelyingParty derives the relying-party ID (domain) and the allowed
// origin for a request: the --public-url override when set, otherwise the
// request's own Host / X-Forwarded-Host and X-Forwarded-Proto. Safe without
// configuration because the browser binds a passkey to the domain it was
// created on — a spoofed Host cannot make an existing passkey work elsewhere.
func passkeyRelyingParty(r *http.Request) (rpID, origin string) {
	if publicURL != "" {
		if u, err := url.Parse(publicURL); err == nil {
			return u.Hostname(), u.Scheme + "://" + u.Host
		}
	}
	host := r.Host
	if fwd := firstForwardedValue(r.Header.Get("X-Forwarded-Host")); fwd != "" {
		host = fwd
	}
	scheme := "http"
	if proto := strings.ToLower(firstForwardedValue(r.Header.Get("X-Forwarded-Proto"))); proto == "https" || (proto == "" && r.TLS != nil) {
		scheme = "https"
	}
	hostname := host
	if h, _, err := net.SplitHostPort(host); err == nil {
		hostname = h
	}
	hostname = strings.Trim(hostname, "[]")
	return strings.ToLower(hostname), scheme + "://" + strings.ToLower(host)
}

func firstForwardedValue(v string) string {
	first, _, _ := strings.Cut(v, ",")
	return strings.TrimSpace(first)
}

func newWebAuthn(r *http.Request) (*webauthn.WebAuthn, error) {
	rpID, origin := passkeyRelyingParty(r)
	return webauthn.New(&webauthn.Config{
		RPID:                  rpID,
		RPDisplayName:         "OmniDB",
		RPOrigins:             []string{origin},
		AttestationPreference: protocol.PreferNoAttestation,
		AuthenticatorSelection: protocol.AuthenticatorSelection{
			ResidentKey:      protocol.ResidentKeyRequirementRequired,
			UserVerification: protocol.VerificationRequired,
		},
	})
}

// --- challenges ---------------------------------------------------------

type passkeyChallenge struct {
	session webauthn.SessionData
	userID  int64 // 0 for sign-in
	kind    string
	expires time.Time
}

var (
	passkeyChallengesMu sync.Mutex
	passkeyChallenges   = map[string]*passkeyChallenge{}
)

// storePasskeyChallenge keeps a ceremony's session data in server memory and
// returns the opaque id the client sends back.
func storePasskeyChallenge(kind string, userID int64, s *webauthn.SessionData) (string, error) {
	id, err := randomToken()
	if err != nil {
		return "", err
	}
	now := time.Now()
	passkeyChallengesMu.Lock()
	defer passkeyChallengesMu.Unlock()
	if len(passkeyChallenges) >= passkeyMaxChallenges {
		for k, c := range passkeyChallenges {
			if now.After(c.expires) {
				delete(passkeyChallenges, k)
			}
		}
		// Still full: drop the oldest instead of refusing. Anyone can start a
		// sign-in, so refusing would let a flood of them lock out every user
		// whose account requires a passkey.
		if len(passkeyChallenges) >= passkeyMaxChallenges {
			oldest := ""
			for k, c := range passkeyChallenges {
				if oldest == "" || c.expires.Before(passkeyChallenges[oldest].expires) {
					oldest = k
				}
			}
			delete(passkeyChallenges, oldest)
		}
	}
	passkeyChallenges[id] = &passkeyChallenge{session: *s, userID: userID, kind: kind, expires: now.Add(passkeyChallengeTTL)}
	return id, nil
}

// takePasskeyChallenge returns and removes a challenge: each is single use,
// whether or not the ceremony then succeeds.
func takePasskeyChallenge(id, kind string, userID int64) (*webauthn.SessionData, bool) {
	passkeyChallengesMu.Lock()
	c, ok := passkeyChallenges[id]
	delete(passkeyChallenges, id)
	passkeyChallengesMu.Unlock()
	if !ok || c.kind != kind || c.userID != userID || time.Now().After(c.expires) {
		return nil, false
	}
	return &c.session, true
}

// --- storage ------------------------------------------------------------

type passkeyUser struct {
	id          int64
	username    string
	credentials []webauthn.Credential
}

func passkeyHandle(userID int64) []byte {
	b := make([]byte, 8)
	binary.BigEndian.PutUint64(b, uint64(userID))
	return b
}

func passkeyUserIDFromHandle(h []byte) (int64, bool) {
	if len(h) != 8 {
		return 0, false
	}
	return int64(binary.BigEndian.Uint64(h)), true
}

func (u *passkeyUser) WebAuthnID() []byte                         { return passkeyHandle(u.id) }
func (u *passkeyUser) WebAuthnName() string                       { return u.username }
func (u *passkeyUser) WebAuthnDisplayName() string                { return u.username }
func (u *passkeyUser) WebAuthnCredentials() []webauthn.Credential { return u.credentials }

func credentialFlagsByte(f webauthn.CredentialFlags) byte {
	var b protocol.AuthenticatorFlags
	if f.UserPresent {
		b |= protocol.FlagUserPresent
	}
	if f.UserVerified {
		b |= protocol.FlagUserVerified
	}
	if f.BackupEligible {
		b |= protocol.FlagBackupEligible
	}
	if f.BackupState {
		b |= protocol.FlagBackupState
	}
	return byte(b)
}

func joinTransports(t []protocol.AuthenticatorTransport) string {
	parts := make([]string, len(t))
	for i, v := range t {
		parts[i] = string(v)
	}
	return strings.Join(parts, ",")
}

func splitTransports(s string) []protocol.AuthenticatorTransport {
	if s == "" {
		return nil
	}
	var out []protocol.AuthenticatorTransport
	for _, p := range strings.Split(s, ",") {
		out = append(out, protocol.AuthenticatorTransport(p))
	}
	return out
}

const passkeyColumns = `credential_id, public_key, sign_count, flags, transports, aaguid`

func scanPasskeyCredential(rows interface{ Scan(...any) error }) (webauthn.Credential, error) {
	var (
		cred       webauthn.Credential
		signCount  int64
		flags      int64
		transports sql.NullString
	)
	if err := rows.Scan(&cred.ID, &cred.PublicKey, &signCount, &flags, &transports, &cred.Authenticator.AAGUID); err != nil {
		return cred, err
	}
	cred.Authenticator.SignCount = uint32(signCount)
	cred.Flags = webauthn.NewCredentialFlags(protocol.AuthenticatorFlags(byte(flags)))
	cred.Transport = splitTransports(transports.String)
	return cred, nil
}

func loadPasskeyCredentials(db *sql.DB, userID int64) ([]webauthn.Credential, error) {
	rows, err := db.Query(`select `+passkeyColumns+` from OmniDB_app_passkey where user_id = ? order by id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []webauthn.Credential
	for rows.Next() {
		c, err := scanPasskeyCredential(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func countPasskeys(db *sql.DB, userID int64) (int, error) {
	var n int
	err := db.QueryRow(`select count(*) from OmniDB_app_passkey where user_id = ?`, userID).Scan(&n)
	return n, err
}

// passkeyRequired reports the user's enforcement flag; on by default, also for
// a user whose details row has not been created yet.
func passkeyRequired(db *sql.DB, userID int64) (bool, error) {
	var v int
	err := db.QueryRow(`select passkey_required from OmniDB_app_userdetails where user_id = ?`, userID).Scan(&v)
	if err == sql.ErrNoRows {
		return true, nil
	}
	return v != 0, err
}

func setPasskeyRequired(db *sql.DB, userID int64, required bool) error {
	if _, _, _, err := userCSVPrefs(db, userID); err != nil { // makes sure the row exists
		return err
	}
	v := 0
	if required {
		v = 1
	}
	_, err := db.Exec(`update OmniDB_app_userdetails set passkey_required = ? where user_id = ?`, v, userID)
	return err
}

// passkeyEnforced reports whether the user may only sign in with a passkey:
// at least one is registered and enforcement is on.
func passkeyEnforced(db *sql.DB, userID int64) (bool, error) {
	n, err := countPasskeys(db, userID)
	if err != nil || n == 0 {
		return false, err
	}
	return passkeyRequired(db, userID)
}

// --- handlers -----------------------------------------------------------

// passkeyGate runs the checks every passkey endpoint shares: server mode only
// (matches handleSignIn's app-mode answer) and, for state-changing routes, the
// CSRF double-submit (requireCSRF already covers the mux; this is the same
// belt-and-braces handleSignIn has).
func passkeyGate(w http.ResponseWriter, r *http.Request) bool {
	if appToken != "" {
		writeEnvelope(w, -2, false, -1)
		return false
	}
	if r.Method != http.MethodGet && !checkCSRF(r) {
		writeBadRequest(w)
		return false
	}
	return true
}

// passkeySession is passkeyGate plus a signed-in user.
func passkeySession(w http.ResponseWriter, r *http.Request, upstream *url.URL) (*WhoAmI, bool) {
	if !passkeyGate(w, r) {
		return nil, false
	}
	who, err := resolveIdentity(upstream, r.Header.Get("Cookie"))
	if err != nil || !who.Authenticated {
		writeUnauthenticated(w)
		return nil, false
	}
	return who, true
}

func readJSONBody(w http.ResponseWriter, r *http.Request, v any) bool {
	raw, err := readFormData(r)
	if err != nil || raw == "" || json.Unmarshal([]byte(raw), v) != nil {
		writeBadRequest(w)
		return false
	}
	return true
}

func passkeyUserByID(db *sql.DB, id int64) (*passkeyUser, error) {
	u := &passkeyUser{id: id}
	if err := db.QueryRow(`select username from auth_user where id = ? and is_active = 1`, id).Scan(&u.username); err != nil {
		return nil, err
	}
	creds, err := loadPasskeyCredentials(db, id)
	if err != nil {
		return nil, err
	}
	u.credentials = creds
	return u, nil
}

func handlePasskeyRegisterBegin(upstream *url.URL) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		who, ok := passkeySession(w, r, upstream)
		if !ok {
			return
		}
		db, err := openAppDB(upstream)
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		defer db.Close()

		user, err := passkeyUserByID(db, int64(who.UserID))
		if err != nil {
			writeUnauthenticated(w)
			return
		}
		wa, err := newWebAuthn(r)
		if err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		creation, session, err := wa.BeginRegistration(user,
			webauthn.WithExclusions(webauthn.Credentials(user.credentials).CredentialDescriptors()),
			webauthn.WithResidentKeyRequirement(protocol.ResidentKeyRequirementRequired),
			webauthn.WithAuthenticatorSelection(protocol.AuthenticatorSelection{
				ResidentKey:      protocol.ResidentKeyRequirementRequired,
				UserVerification: protocol.VerificationRequired,
			}),
			webauthn.WithConveyancePreference(protocol.PreferNoAttestation),
		)
		if err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		id, err := storePasskeyChallenge("register", user.id, session)
		if err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		writeEnvelope(w, map[string]any{"session_id": id, "options": creation}, false, -1)
	}
}

type passkeyRegisterFinishRequest struct {
	SessionID  string          `json:"session_id"`
	Name       string          `json:"name"`
	Credential json.RawMessage `json:"credential"`
}

func handlePasskeyRegisterFinish(upstream *url.URL) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		who, ok := passkeySession(w, r, upstream)
		if !ok {
			return
		}
		var req passkeyRegisterFinishRequest
		if !readJSONBody(w, r, &req) {
			return
		}
		session, ok := takePasskeyChallenge(req.SessionID, "register", int64(who.UserID))
		if !ok {
			writeEnvelope(w, passkeyMsg(r, "passkey.error.expired"), true, -1)
			return
		}
		db, err := openAppDB(upstream)
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		defer db.Close()

		user, err := passkeyUserByID(db, int64(who.UserID))
		if err != nil {
			writeUnauthenticated(w)
			return
		}
		wa, err := newWebAuthn(r)
		if err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		parsed, err := protocol.ParseCredentialCreationResponseBytes(req.Credential)
		if err != nil {
			writeEnvelope(w, passkeyMsg(r, "passkey.error.failed"), true, -1)
			return
		}
		cred, err := wa.CreateCredential(user, *session, parsed)
		if err != nil {
			log.Printf("passkey register for user %d refused: %v", user.id, err)
			writeEnvelope(w, passkeyMsg(r, "passkey.error.failed"), true, -1)
			return
		}
		err = insertPasskey(db, user.id, cred, req.Name)
		if err != nil {
			writeEnvelope(w, passkeyMsg(r, "passkey.error.failed"), true, -1)
			return
		}
		writeEnvelope(w, 0, false, -1)
	}
}

// insertPasskey stores a freshly registered credential. exec is a *sql.DB or a
// *sql.Tx.
func insertPasskey(exec interface {
	Exec(string, ...any) (sql.Result, error)
}, userID int64, cred *webauthn.Credential, name string) error {
	name = strings.TrimSpace(name)
	if runes := []rune(name); len(runes) > passkeyMaxNameRunes {
		name = string(runes[:passkeyMaxNameRunes])
	}
	if name == "" {
		name = "Passkey"
	}
	_, err := exec.Exec(
		`insert into OmniDB_app_passkey (user_id, credential_id, public_key, sign_count, flags, transports, aaguid, name, created_at)
		 values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		userID, cred.ID, cred.PublicKey, int64(cred.Authenticator.SignCount), int64(credentialFlagsByte(cred.Flags)),
		joinTransports(cred.Transport), cred.Authenticator.AAGUID, name, time.Now().UTC().Format(time.RFC3339),
	)
	return err
}

func handlePasskeyLoginBegin(upstream *url.URL) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !passkeyGate(w, r) {
			return
		}
		if loginThrottled(r, "") {
			writeEnvelope(w, i18n.T(i18n.ResolveLanguage("auto", r.Header.Get("Accept-Language")), "login.too_many_attempts"), true, -1)
			return
		}
		wa, err := newWebAuthn(r)
		if err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		assertion, session, err := wa.BeginDiscoverableLogin(webauthn.WithUserVerification(protocol.VerificationRequired))
		if err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		id, err := storePasskeyChallenge("login", 0, session)
		if err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		writeEnvelope(w, map[string]any{"session_id": id, "options": assertion}, false, -1)
	}
}

type passkeyLoginFinishRequest struct {
	SessionID  string          `json:"session_id"`
	Credential json.RawMessage `json:"credential"`
}

func handlePasskeyLoginFinish(upstream *url.URL) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !passkeyGate(w, r) {
			return
		}
		var req passkeyLoginFinishRequest
		if !readJSONBody(w, r, &req) {
			return
		}
		if loginThrottled(r, "") {
			writeEnvelope(w, i18n.T(i18n.ResolveLanguage("auto", r.Header.Get("Accept-Language")), "login.too_many_attempts"), true, -1)
			return
		}
		fail := func() {
			recordLoginFailure(r, "")
			writeEnvelope(w, passkeyMsg(r, "passkey.error.failed"), true, -1)
		}
		session, ok := takePasskeyChallenge(req.SessionID, "login", 0)
		if !ok {
			fail()
			return
		}
		db, err := openAppDB(upstream)
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		defer db.Close()
		wa, err := newWebAuthn(r)
		if err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		parsed, err := protocol.ParseCredentialRequestResponseBytes(req.Credential)
		if err != nil {
			fail()
			return
		}

		var rowID int64
		handler := func(rawID, userHandle []byte) (webauthn.User, error) {
			uid, ok := passkeyUserIDFromHandle(userHandle)
			if !ok {
				return nil, errors.New("bad user handle")
			}
			var owner int64
			if err := db.QueryRow(`select id, user_id from OmniDB_app_passkey where credential_id = ?`, rawID).Scan(&rowID, &owner); err != nil || owner != uid {
				return nil, errors.New("unknown credential")
			}
			return passkeyUserByID(db, uid)
		}
		user, cred, err := wa.ValidatePasskeyLogin(handler, *session, parsed)
		if err != nil {
			log.Printf("passkey sign-in refused: %v", err)
			fail()
			return
		}
		pu := user.(*passkeyUser)
		if cred.Authenticator.CloneWarning {
			log.Printf("passkey sign-in refused for user %q: signature counter did not increase (possible cloned authenticator)", pu.username)
			fail()
			return
		}
		if _, err := db.Exec(`update OmniDB_app_passkey set sign_count = ?, flags = ?, last_used_at = ? where id = ?`,
			int64(cred.Authenticator.SignCount), int64(credentialFlagsByte(cred.Flags)), time.Now().UTC().Format(time.RFC3339), rowID); err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		appUser, err := lookupAppUser(db, pu.username)
		if err != nil || !appUser.IsActive {
			fail()
			return
		}
		clearLoginFailures(r, pu.username)
		if err := finishLogin(w, r, db, appUser); err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		writeEnvelope(w, 0, false, -1)
	}
}

type passkeyInfo struct {
	ID         int64   `json:"id"`
	Name       string  `json:"name"`
	CreatedAt  string  `json:"created_at"`
	LastUsedAt *string `json:"last_used_at"`
}

func listPasskeys(db *sql.DB, userID int64) ([]passkeyInfo, error) {
	rows, err := db.Query(`select id, coalesce(name, ''), created_at, last_used_at from OmniDB_app_passkey where user_id = ? order by id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []passkeyInfo{}
	for rows.Next() {
		var p passkeyInfo
		var last sql.NullString
		if err := rows.Scan(&p.ID, &p.Name, &p.CreatedAt, &last); err != nil {
			return nil, err
		}
		if last.Valid {
			p.LastUsedAt = &last.String
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func handlePasskeyList(upstream *url.URL) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		who, ok := passkeySession(w, r, upstream)
		if !ok {
			return
		}
		db, err := openAppDB(upstream)
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		defer db.Close()
		list, err := listPasskeys(db, int64(who.UserID))
		if err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		required, _ := passkeyRequired(db, int64(who.UserID))
		writeEnvelope(w, map[string]any{"passkeys": list, "required": required}, false, -1)
	}
}

func handlePasskeyDelete(upstream *url.URL) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		who, ok := passkeySession(w, r, upstream)
		if !ok {
			return
		}
		var req struct {
			ID int64 `json:"id"`
		}
		if !readJSONBody(w, r, &req) {
			return
		}
		db, err := openAppDB(upstream)
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		defer db.Close()
		// Own passkeys only: the user_id match is the authorization check.
		if _, err := db.Exec(`delete from OmniDB_app_passkey where id = ? and user_id = ?`, req.ID, who.UserID); err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		writeEnvelope(w, 0, false, -1)
	}
}

// handlePasskeyAdminSummary lists every user's passkey count and enforcement
// flag (superuser only), for the user administration screen.
func handlePasskeyAdminSummary(upstream *url.URL) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !passkeyGate(w, r) {
			return
		}
		if _, ok := requireSuperuser(w, r, upstream); !ok {
			return
		}
		db, err := openAppDB(upstream)
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		defer db.Close()
		rows, err := db.Query(`select u.id,
			(select count(*) from OmniDB_app_passkey p where p.user_id = u.id),
			coalesce((select d.passkey_required from OmniDB_app_userdetails d where d.user_id = u.id), 1)
			from auth_user u order by u.id`)
		if err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		defer rows.Close()
		type entry struct {
			UserID   int64 `json:"user_id"`
			Count    int   `json:"count"`
			Required bool  `json:"required"`
		}
		out := []entry{}
		for rows.Next() {
			var e entry
			var req int
			if err := rows.Scan(&e.UserID, &e.Count, &req); err != nil {
				writeEnvelope(w, err.Error(), true, -1)
				return
			}
			e.Required = req != 0
			out = append(out, e)
		}
		writeEnvelope(w, out, false, -1)
	}
}

func handlePasskeyAdminDeleteAll(upstream *url.URL) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !passkeyGate(w, r) {
			return
		}
		if _, ok := requireSuperuser(w, r, upstream); !ok {
			return
		}
		var req struct {
			UserID int64 `json:"user_id"`
		}
		if !readJSONBody(w, r, &req) {
			return
		}
		db, err := openAppDB(upstream)
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		defer db.Close()
		if _, err := db.Exec(`delete from OmniDB_app_passkey where user_id = ?`, req.UserID); err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		writeEnvelope(w, 0, false, -1)
	}
}

func handlePasskeyAdminSetRequired(upstream *url.URL) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !passkeyGate(w, r) {
			return
		}
		if _, ok := requireSuperuser(w, r, upstream); !ok {
			return
		}
		var req struct {
			UserID   int64 `json:"user_id"`
			Required bool  `json:"required"`
		}
		if !readJSONBody(w, r, &req) {
			return
		}
		db, err := openAppDB(upstream)
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		defer db.Close()
		var exists int
		if err := db.QueryRow(`select 1 from auth_user where id = ?`, req.UserID).Scan(&exists); err != nil {
			writeBadRequest(w)
			return
		}
		if err := setPasskeyRequired(db, req.UserID, req.Required); err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		writeEnvelope(w, 0, false, -1)
	}
}

func passkeyMsg(r *http.Request, key string) string {
	return i18n.T(i18n.ResolveLanguage("auto", r.Header.Get("Accept-Language")), key)
}

func registerPasskeyRoutes(mux *http.ServeMux, upstream *url.URL) {
	mux.Handle("/passkey/register/begin", handlePasskeyRegisterBegin(upstream))
	mux.Handle("/passkey/register/finish", handlePasskeyRegisterFinish(upstream))
	mux.Handle("/passkey/login/begin", handlePasskeyLoginBegin(upstream))
	mux.Handle("/passkey/login/finish", handlePasskeyLoginFinish(upstream))
	mux.Handle("/passkey/list", handlePasskeyList(upstream))
	mux.Handle("/passkey/delete", handlePasskeyDelete(upstream))
	mux.Handle("/passkey/admin/summary", handlePasskeyAdminSummary(upstream))
	mux.Handle("/passkey/admin/delete_all", handlePasskeyAdminDeleteAll(upstream))
	mux.Handle("/passkey/admin/set_required", handlePasskeyAdminSetRequired(upstream))
}

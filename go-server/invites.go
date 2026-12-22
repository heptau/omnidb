package main

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"

	"omnidb-server/i18n"
)

// Invitation links: a superuser creates a user without a usable password (or
// re-invites an existing one, e.g. after a lost passkey) and hands out a
// single-use link. Opening it shows the login page in invitation mode, where
// the invited user registers their first passkey and is signed in.
//
// The token lives in the link's #fragment, so it never reaches server logs or
// Referer headers; only its SHA-256 is stored, and it is consumed in the same
// transaction that stores the passkey. Server mode only, like all passkeys.

const (
	inviteTableDDL = `
CREATE TABLE IF NOT EXISTS "OmniDB_app_invite" (
	"id" integer NOT NULL PRIMARY KEY AUTOINCREMENT,
	"user_id" integer NOT NULL REFERENCES "auth_user" ("id") ON DELETE CASCADE,
	"token_hash" text NOT NULL UNIQUE,
	"created_at" text NOT NULL,
	"expires_at" text NOT NULL,
	"used_at" text
);
CREATE INDEX IF NOT EXISTS "OmniDB_app_invite_user_id" ON "OmniDB_app_invite" ("user_id");`

	inviteTTL          = 7 * 24 * time.Hour
	inviteMaxNameRunes = 150
)

func inviteTokenHash(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}

func timeStamp(t time.Time) string { return t.UTC().Format(time.RFC3339) }

// createInvite replaces the user's unused invitations with a new one and
// returns its token and expiry.
func createInvite(db *sql.DB, userID int64) (token string, expires time.Time, err error) {
	token, err = randomToken()
	if err != nil {
		return "", time.Time{}, err
	}
	now := time.Now()
	expires = now.Add(inviteTTL)
	tx, err := db.Begin()
	if err != nil {
		return "", time.Time{}, err
	}
	defer tx.Rollback()
	if _, err = tx.Exec(`delete from OmniDB_app_invite where user_id = ? and used_at is null`, userID); err != nil {
		return "", time.Time{}, err
	}
	if _, err = tx.Exec(`insert into OmniDB_app_invite (user_id, token_hash, created_at, expires_at) values (?, ?, ?, ?)`,
		userID, inviteTokenHash(token), timeStamp(now), timeStamp(expires)); err != nil {
		return "", time.Time{}, err
	}
	return token, expires, tx.Commit()
}

// lookupInvite resolves a token to its user if the invitation is unused,
// unexpired and the account is active.
func lookupInvite(db *sql.DB, token string) (userID int64, username string, ok bool) {
	if token == "" {
		return 0, "", false
	}
	err := db.QueryRow(`select u.id, u.username from OmniDB_app_invite i join auth_user u on u.id = i.user_id
		where i.token_hash = ? and i.used_at is null and i.expires_at > ? and u.is_active = 1`,
		inviteTokenHash(token), timeStamp(time.Now())).Scan(&userID, &username)
	return userID, username, err == nil
}

func inviteURL(r *http.Request, token string) string {
	_, origin := passkeyRelyingParty(r)
	return origin + "/omnidb_login/#invite=" + token
}

func inviteMsg(r *http.Request, key string) string { return passkeyMsg(r, key) }

func validInviteUsername(name string) bool {
	if name == "" || len([]rune(name)) > inviteMaxNameRunes {
		return false
	}
	for _, c := range name {
		if unicode.IsControl(c) {
			return false
		}
	}
	return true
}

// handleInviteCreate makes a single-use link for an existing user (superuser only).
func handleInviteCreate(upstream *url.URL) http.HandlerFunc {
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
		var active int
		if err := db.QueryRow(`select is_active from auth_user where id = ?`, req.UserID).Scan(&active); err != nil || active == 0 {
			writeBadRequest(w)
			return
		}
		writeInvite(w, r, db, req.UserID)
	}
}

// handleInviteNewUser creates a user with no usable password plus an invitation.
func handleInviteNewUser(upstream *url.URL) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !passkeyGate(w, r) {
			return
		}
		if _, ok := requireSuperuser(w, r, upstream); !ok {
			return
		}
		var req struct {
			Username string `json:"username"`
		}
		if !readJSONBody(w, r, &req) {
			return
		}
		name := strings.TrimSpace(req.Username)
		if !validInviteUsername(name) {
			writeEnvelope(w, inviteMsg(r, "invite.error.username"), true, -1)
			return
		}
		db, err := openAppDB(upstream)
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		defer db.Close()
		if _, err := lookupAppUser(db, name); err == nil {
			writeEnvelope(w, inviteMsg(r, "invite.error.exists"), true, -1)
			return
		}
		// Nobody knows this password: the account is reachable only through
		// the invitation (and, after that, its passkey).
		pw, err := randomToken()
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		if err := createDjangoUser(db, name, pw); err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		u, err := lookupAppUser(db, name)
		if err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		writeInvite(w, r, db, u.ID)
	}
}

func writeInvite(w http.ResponseWriter, r *http.Request, db *sql.DB, userID int64) {
	token, expires, err := createInvite(db, userID)
	if err != nil {
		writeEnvelope(w, err.Error(), true, -1)
		return
	}
	writeEnvelope(w, map[string]any{"url": inviteURL(r, token), "expires_at": timeStamp(expires)}, false, -1)
}

type inviteTokenRequest struct {
	Token string `json:"token"`
}

// invitePublicGate is passkeyGate plus the sign-in throttle every public
// invitation endpoint shares.
func invitePublicGate(w http.ResponseWriter, r *http.Request) bool {
	if !passkeyGate(w, r) {
		return false
	}
	if loginThrottled(r, "") {
		writeEnvelope(w, i18n.T(i18n.ResolveLanguage("auto", r.Header.Get("Accept-Language")), "login.too_many_attempts"), true, -1)
		return false
	}
	return true
}

func inviteInvalid(w http.ResponseWriter, r *http.Request) {
	recordLoginFailure(r, "")
	writeEnvelope(w, inviteMsg(r, "invite.error.invalid"), true, -1)
}

// handleInviteInfo tells the login page whose invitation this is.
func handleInviteInfo(upstream *url.URL) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !invitePublicGate(w, r) {
			return
		}
		var req inviteTokenRequest
		if !readJSONBody(w, r, &req) {
			return
		}
		db, err := openAppDB(upstream)
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		defer db.Close()
		_, username, ok := lookupInvite(db, req.Token)
		if !ok {
			inviteInvalid(w, r)
			return
		}
		writeEnvelope(w, map[string]any{"username": username}, false, -1)
	}
}

func handleInviteRegisterBegin(upstream *url.URL) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !invitePublicGate(w, r) {
			return
		}
		var req inviteTokenRequest
		if !readJSONBody(w, r, &req) {
			return
		}
		db, err := openAppDB(upstream)
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		defer db.Close()
		uid, _, ok := lookupInvite(db, req.Token)
		if !ok {
			inviteInvalid(w, r)
			return
		}
		user, err := passkeyUserByID(db, uid)
		if err != nil {
			inviteInvalid(w, r)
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
		id, err := storePasskeyChallenge("invite", user.id, session)
		if err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		writeEnvelope(w, map[string]any{"session_id": id, "options": creation}, false, -1)
	}
}

type inviteFinishRequest struct {
	Token      string          `json:"token"`
	SessionID  string          `json:"session_id"`
	Name       string          `json:"name"`
	Credential json.RawMessage `json:"credential"`
}

// handleInviteRegisterFinish verifies the new passkey, then in one transaction
// consumes the invitation and stores it, and signs the user in.
func handleInviteRegisterFinish(upstream *url.URL) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !invitePublicGate(w, r) {
			return
		}
		var req inviteFinishRequest
		if !readJSONBody(w, r, &req) {
			return
		}
		db, err := openAppDB(upstream)
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		defer db.Close()
		uid, _, ok := lookupInvite(db, req.Token)
		if !ok {
			inviteInvalid(w, r)
			return
		}
		session, ok := takePasskeyChallenge(req.SessionID, "invite", uid)
		if !ok {
			recordLoginFailure(r, "")
			writeEnvelope(w, passkeyMsg(r, "passkey.error.expired"), true, -1)
			return
		}
		user, err := passkeyUserByID(db, uid)
		if err != nil {
			inviteInvalid(w, r)
			return
		}
		wa, err := newWebAuthn(r)
		if err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		parsed, err := protocol.ParseCredentialCreationResponseBytes(req.Credential)
		if err != nil {
			recordLoginFailure(r, "")
			writeEnvelope(w, passkeyMsg(r, "passkey.error.failed"), true, -1)
			return
		}
		cred, err := wa.CreateCredential(user, *session, parsed)
		if err != nil {
			log.Printf("invitation passkey for user %d refused: %v", uid, err)
			recordLoginFailure(r, "")
			writeEnvelope(w, passkeyMsg(r, "passkey.error.failed"), true, -1)
			return
		}

		tx, err := db.Begin()
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		defer tx.Rollback()
		res, err := tx.Exec(`update OmniDB_app_invite set used_at = ? where token_hash = ? and used_at is null and expires_at > ?`,
			timeStamp(time.Now()), inviteTokenHash(req.Token), timeStamp(time.Now()))
		if err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		if n, _ := res.RowsAffected(); n != 1 {
			inviteInvalid(w, r) // used by a concurrent request, or expired meanwhile
			return
		}
		if err := insertPasskey(tx, uid, cred, req.Name); err != nil {
			writeEnvelope(w, passkeyMsg(r, "passkey.error.failed"), true, -1)
			return
		}
		if err := tx.Commit(); err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}

		appUser, err := lookupAppUser(db, user.username)
		if err != nil || !appUser.IsActive {
			inviteInvalid(w, r)
			return
		}
		if err := finishLogin(w, r, db, appUser); err != nil {
			writeEnvelope(w, -1, false, -1)
			return
		}
		writeEnvelope(w, 0, false, -1)
	}
}

func registerInviteRoutes(mux *http.ServeMux, upstream *url.URL) {
	mux.Handle("/invite/create", handleInviteCreate(upstream))
	mux.Handle("/invite/new_user", handleInviteNewUser(upstream))
	mux.Handle("/invite/info", handleInviteInfo(upstream))
	mux.Handle("/invite/register/begin", handleInviteRegisterBegin(upstream))
	mux.Handle("/invite/register/finish", handleInviteRegisterFinish(upstream))
}

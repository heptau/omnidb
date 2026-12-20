package main

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"database/sql"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"

	"github.com/fxamacker/cbor/v2"
)

// --- test harness ---------------------------------------------------------

// passkeyTestEnv points the app database at a fresh temp file (bootstrap runs
// for real, so the passkey table and column come from the actual migration)
// and creates the users the tests sign in as.
func passkeyTestEnv(t *testing.T) (*sql.DB, *url.URL) {
	t.Helper()
	dir := t.TempDir()
	appDBPathMu.Lock()
	oldPath := appDBPathVal
	appDBPathVal = filepath.Join(dir, "omnidb.db")
	appDBPathMu.Unlock()
	appDBBootstrapMu.Lock()
	oldDone := appDBBootstrapDone
	appDBBootstrapDone = false
	appDBBootstrapMu.Unlock()
	oldToken, oldPublic := appToken, publicURL
	appToken, publicURL = "", ""
	t.Cleanup(func() {
		appDBPathMu.Lock()
		appDBPathVal = oldPath
		appDBPathMu.Unlock()
		appDBBootstrapMu.Lock()
		appDBBootstrapDone = oldDone
		appDBBootstrapMu.Unlock()
		appToken, publicURL = oldToken, oldPublic
	})
	up := &url.URL{Scheme: "http", Host: "127.0.0.1:0"}
	db, err := openAppDB(up)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if err := createDjangoUser(db, "bob", "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	return db, up
}

type testEnvelope struct {
	VData  json.RawMessage `json:"v_data"`
	VError bool            `json:"v_error"`
}

func call(t *testing.T, h http.Handler, method, path, host string, body any, cookies ...*http.Cookie) testEnvelope {
	t.Helper()
	// Same wire format as the frontend's execAjax: form-encoded, JSON in "data".
	var rdr *strings.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rdr = strings.NewReader(url.Values{"data": {string(b)}}.Encode())
	} else {
		rdr = strings.NewReader("")
	}
	req := httptest.NewRequest(method, path, rdr)
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	if host != "" {
		req.Host = host
	}
	req.RemoteAddr = "192.0.2.10:1234"
	req.AddCookie(&http.Cookie{Name: csrfCookieName, Value: "tok"})
	req.Header.Set("X-CSRFToken", "tok")
	for _, c := range cookies {
		req.AddCookie(c)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var env testEnvelope
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("%s %s: bad response %q: %v", method, path, rec.Body.String(), err)
	}
	// Surface any session cookie set by the handler.
	for _, c := range rec.Result().Cookies() {
		if c.Name == nativeSessionCookieName {
			lastSessionCookie = c
		}
	}
	return env
}

var lastSessionCookie *http.Cookie

func (e testEnvelope) int(t *testing.T) int {
	t.Helper()
	var n int
	if err := json.Unmarshal(e.VData, &n); err != nil {
		t.Fatalf("v_data %s is not an int", e.VData)
	}
	return n
}

func sessionCookieFor(t *testing.T, db *sql.DB, username string) *http.Cookie {
	t.Helper()
	u, err := lookupAppUser(db, username)
	if err != nil {
		t.Fatal(err)
	}
	key, err := createNativeSession(int(u.ID), u.Username, u.IsSuperuser, "utf-8", ";", "auto")
	if err != nil {
		t.Fatal(err)
	}
	return &http.Cookie{Name: nativeSessionCookieName, Value: key}
}

// --- software authenticator (ES256, attestation "none") -------------------

type softAuth struct {
	key        *ecdsa.PrivateKey
	credID     []byte
	userHandle []byte
	counter    uint32
	flags      byte // 0x01 UP | 0x04 UV | 0x08 BE...
}

func newSoftAuth(t *testing.T) *softAuth {
	t.Helper()
	k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	id := make([]byte, 32)
	rand.Read(id)
	return &softAuth{key: k, credID: id, flags: 0x01 | 0x04}
}

func b64(b []byte) string { return base64.RawURLEncoding.EncodeToString(b) }

func rpHash(rpID string) []byte { h := sha256.Sum256([]byte(rpID)); return h[:] }

func (a *softAuth) register(t *testing.T, optsJSON json.RawMessage, origin string) json.RawMessage {
	t.Helper()
	var opts struct {
		PublicKey struct {
			Challenge string              `json:"challenge"`
			RP        struct{ ID string } `json:"rp"`
			User      struct{ ID string } `json:"user"`
		} `json:"publicKey"`
	}
	if err := json.Unmarshal(optsJSON, &opts); err != nil {
		t.Fatal(err)
	}
	a.userHandle, _ = base64.RawURLEncoding.DecodeString(opts.PublicKey.User.ID)

	x := a.key.PublicKey.X.FillBytes(make([]byte, 32))
	y := a.key.PublicKey.Y.FillBytes(make([]byte, 32))
	cose, err := cbor.Marshal(map[int]any{1: 2, 3: -7, -1: 1, -2: x, -3: y})
	if err != nil {
		t.Fatal(err)
	}
	var auth bytes.Buffer
	auth.Write(rpHash(opts.PublicKey.RP.ID))
	auth.WriteByte(a.flags | 0x40) // + attested credential data
	binary.Write(&auth, binary.BigEndian, a.counter)
	auth.Write(make([]byte, 16)) // zero AAGUID
	binary.Write(&auth, binary.BigEndian, uint16(len(a.credID)))
	auth.Write(a.credID)
	auth.Write(cose)
	att, err := cbor.Marshal(map[string]any{"fmt": "none", "attStmt": map[string]any{}, "authData": auth.Bytes()})
	if err != nil {
		t.Fatal(err)
	}
	cd, _ := json.Marshal(map[string]any{"type": "webauthn.create", "challenge": opts.PublicKey.Challenge, "origin": origin, "crossOrigin": false})
	out, _ := json.Marshal(map[string]any{
		"id": b64(a.credID), "rawId": b64(a.credID), "type": "public-key",
		"response": map[string]any{"clientDataJSON": b64(cd), "attestationObject": b64(att), "transports": []string{"internal"}},
	})
	return out
}

func (a *softAuth) assert(t *testing.T, optsJSON json.RawMessage, origin string) json.RawMessage {
	t.Helper()
	var opts struct {
		PublicKey struct {
			Challenge string `json:"challenge"`
			RPID      string `json:"rpId"`
		} `json:"publicKey"`
	}
	if err := json.Unmarshal(optsJSON, &opts); err != nil {
		t.Fatal(err)
	}
	var auth bytes.Buffer
	auth.Write(rpHash(opts.PublicKey.RPID))
	auth.WriteByte(a.flags)
	binary.Write(&auth, binary.BigEndian, a.counter)
	cd, _ := json.Marshal(map[string]any{"type": "webauthn.get", "challenge": opts.PublicKey.Challenge, "origin": origin, "crossOrigin": false})
	cdHash := sha256.Sum256(cd)
	digest := sha256.Sum256(append(append([]byte{}, auth.Bytes()...), cdHash[:]...))
	sig, err := ecdsa.SignASN1(rand.Reader, a.key, digest[:])
	if err != nil {
		t.Fatal(err)
	}
	out, _ := json.Marshal(map[string]any{
		"id": b64(a.credID), "rawId": b64(a.credID), "type": "public-key",
		"response": map[string]any{
			"clientDataJSON": b64(cd), "authenticatorData": b64(auth.Bytes()),
			"signature": b64(sig), "userHandle": b64(a.userHandle),
		},
	})
	return out
}

type ceremony struct {
	SessionID string          `json:"session_id"`
	Options   json.RawMessage `json:"options"`
}

func beginCeremony(t *testing.T, h http.Handler, path, host string, cookies ...*http.Cookie) ceremony {
	t.Helper()
	env := call(t, h, "POST", path, host, nil, cookies...)
	if env.VError {
		t.Fatalf("%s: %s", path, env.VData)
	}
	var c ceremony
	if err := json.Unmarshal(env.VData, &c); err != nil {
		t.Fatal(err)
	}
	return c
}

const testHost = "localhost:8080"
const testOrigin = "http://localhost:8080"

// registerPasskey runs a full registration for bob and returns the authenticator.
func registerPasskey(t *testing.T, db *sql.DB, up *url.URL, name string) *softAuth {
	t.Helper()
	sess := sessionCookieFor(t, db, "bob")
	c := beginCeremony(t, handlePasskeyRegisterBegin(up), "/passkey/register/begin", testHost, sess)
	a := newSoftAuth(t)
	cred := a.register(t, c.Options, testOrigin)
	env := call(t, handlePasskeyRegisterFinish(up), "POST", "/passkey/register/finish", testHost,
		map[string]any{"session_id": c.SessionID, "name": name, "credential": json.RawMessage(cred)}, sess)
	if env.VError || env.int(t) != 0 {
		t.Fatalf("register finish failed: %s", env.VData)
	}
	return a
}

func passkeyLogin(t *testing.T, up *url.URL, a *softAuth, host, origin string) testEnvelope {
	t.Helper()
	c := beginCeremony(t, handlePasskeyLoginBegin(up), "/passkey/login/begin", host)
	return call(t, handlePasskeyLoginFinish(up), "POST", "/passkey/login/finish", host,
		map[string]any{"session_id": c.SessionID, "credential": json.RawMessage(a.assert(t, c.Options, origin))})
}

// --- tests ----------------------------------------------------------------

func TestPasskeyRoundTrip(t *testing.T) {
	db, up := passkeyTestEnv(t)
	a := registerPasskey(t, db, up, "Laptop")

	lastSessionCookie = nil
	a.counter = 1
	env := passkeyLogin(t, up, a, testHost, testOrigin)
	if env.VError || env.int(t) != 0 {
		t.Fatalf("sign-in failed: %s", env.VData)
	}
	if lastSessionCookie == nil {
		t.Fatal("no session cookie set after passkey sign-in")
	}
	sess, ok := lookupNativeSession(lastSessionCookie.Value)
	if !ok || sess.Username != "bob" {
		t.Fatalf("session = %+v, ok=%v", sess, ok)
	}

	var count int64
	var last sql.NullString
	db.QueryRow(`select sign_count, last_used_at from OmniDB_app_passkey`).Scan(&count, &last)
	if count != 1 || !last.Valid {
		t.Fatalf("sign_count=%d last_used=%v", count, last)
	}

	// Listing shows it with its name.
	list := call(t, handlePasskeyList(up), "GET", "/passkey/list", testHost, nil, sessionCookieFor(t, db, "bob"))
	var got struct {
		Passkeys []passkeyInfo `json:"passkeys"`
		Required bool          `json:"required"`
	}
	json.Unmarshal(list.VData, &got)
	if len(got.Passkeys) != 1 || got.Passkeys[0].Name != "Laptop" || !got.Required {
		t.Fatalf("list = %+v", got)
	}
}

func TestPasskeyRejectsWrongOrigin(t *testing.T) {
	db, up := passkeyTestEnv(t)
	a := registerPasskey(t, db, up, "k")
	a.counter = 1
	env := passkeyLogin(t, up, a, testHost, "http://evil.example")
	if !env.VError {
		t.Fatalf("sign-in with a wrong origin succeeded: %s", env.VData)
	}
}

func TestPasskeyRegisterRejectsWrongOrigin(t *testing.T) {
	db, up := passkeyTestEnv(t)
	sess := sessionCookieFor(t, db, "bob")
	c := beginCeremony(t, handlePasskeyRegisterBegin(up), "/passkey/register/begin", testHost, sess)
	cred := newSoftAuth(t).register(t, c.Options, "http://evil.example")
	env := call(t, handlePasskeyRegisterFinish(up), "POST", "/passkey/register/finish", testHost,
		map[string]any{"session_id": c.SessionID, "credential": json.RawMessage(cred)}, sess)
	if !env.VError {
		t.Fatal("registration from a wrong origin succeeded")
	}
	if n, _ := countPasskeys(db, 1+0); n != 0 {
		t.Fatal("a passkey was stored")
	}
}

func TestPasskeyChallengeIsSingleUse(t *testing.T) {
	db, up := passkeyTestEnv(t)
	a := registerPasskey(t, db, up, "k")
	a.counter = 1
	c := beginCeremony(t, handlePasskeyLoginBegin(up), "/passkey/login/begin", testHost)
	cred := a.assert(t, c.Options, testOrigin)
	body := map[string]any{"session_id": c.SessionID, "credential": json.RawMessage(cred)}
	if env := call(t, handlePasskeyLoginFinish(up), "POST", "/passkey/login/finish", testHost, body); env.VError {
		t.Fatalf("first use failed: %s", env.VData)
	}
	if env := call(t, handlePasskeyLoginFinish(up), "POST", "/passkey/login/finish", testHost, body); !env.VError {
		t.Fatal("replaying the same assertion succeeded")
	}
}

func TestPasskeyRejectsNonIncreasingCounter(t *testing.T) {
	db, up := passkeyTestEnv(t)
	a := registerPasskey(t, db, up, "k")
	a.counter = 5
	if env := passkeyLogin(t, up, a, testHost, testOrigin); env.VError {
		t.Fatalf("sign-in failed: %s", env.VData)
	}
	a.counter = 5 // not increased: a cloned authenticator
	if env := passkeyLogin(t, up, a, testHost, testOrigin); !env.VError {
		t.Fatal("assertion with a non-increasing counter was accepted")
	}
}

func TestPasskeyUnknownChallengeRejected(t *testing.T) {
	_, up := passkeyTestEnv(t)
	env := call(t, handlePasskeyLoginFinish(up), "POST", "/passkey/login/finish", testHost,
		map[string]any{"session_id": "nope", "credential": map[string]any{}})
	if !env.VError {
		t.Fatal("unknown challenge accepted")
	}
}

func TestPasskeyDeletedWithUser(t *testing.T) {
	db, up := passkeyTestEnv(t)
	registerPasskey(t, db, up, "k")
	u, _ := lookupAppUser(db, "bob")
	if err := deleteUserCascade(db, u.ID); err != nil {
		t.Fatal(err)
	}
	var n int
	db.QueryRow(`select count(*) from OmniDB_app_passkey`).Scan(&n)
	if n != 0 {
		t.Fatalf("%d passkeys left after the user was deleted", n)
	}
}

func TestPasskeyEndpointsDisabledInAppMode(t *testing.T) {
	_, up := passkeyTestEnv(t)
	appToken = "app-token"
	for path, h := range map[string]http.Handler{
		"/passkey/login/begin":    handlePasskeyLoginBegin(up),
		"/passkey/login/finish":   handlePasskeyLoginFinish(up),
		"/passkey/register/begin": handlePasskeyRegisterBegin(up),
		"/passkey/list":           handlePasskeyList(up),
	} {
		method := "POST"
		if path == "/passkey/list" {
			method = "GET"
		}
		env := call(t, h, method, path, testHost, nil)
		if env.VError || env.int(t) != -2 {
			t.Errorf("%s in app mode: %s", path, env.VData)
		}
	}
}

func TestPasswordSignInEnforcement(t *testing.T) {
	db, up := passkeyTestEnv(t)
	signIn := func(pwd string) int {
		env := call(t, handleSignIn(up), "POST", "/sign_in/", testHost, map[string]string{"p_username": "bob", "p_pwd": pwd})
		return env.int(t)
	}

	if got := signIn("correct horse battery"); got != 0 {
		t.Fatalf("no passkey yet: password sign-in = %d, want 0", got)
	}

	registerPasskey(t, db, up, "k")
	if got := signIn("correct horse battery"); got != passkeyRequiredResult {
		t.Fatalf("enforced: correct password = %d, want %d", got, passkeyRequiredResult)
	}
	// No enumeration: a wrong password still gets the generic failure.
	if got := signIn("wrong password"); got != -1 {
		t.Fatalf("enforced: wrong password = %d, want -1", got)
	}

	// Administrator turns enforcement off for the user.
	admin := &appUser{}
	_ = admin
	u, _ := lookupAppUser(db, "bob")
	if err := setPasskeyRequired(db, u.ID, false); err != nil {
		t.Fatal(err)
	}
	if got := signIn("correct horse battery"); got != 0 {
		t.Fatalf("enforcement off: password sign-in = %d, want 0", got)
	}
}

func TestPasskeyAdminEndpointsNeedSuperuser(t *testing.T) {
	db, up := passkeyTestEnv(t)
	registerPasskey(t, db, up, "k")
	u, _ := lookupAppUser(db, "bob")
	bob := sessionCookieFor(t, db, "bob")

	env := call(t, handlePasskeyAdminSetRequired(up), "POST", "/passkey/admin/set_required", testHost,
		map[string]any{"user_id": u.ID, "required": false}, bob)
	if !env.VError {
		t.Fatal("a non-superuser switched enforcement off")
	}
	env = call(t, handlePasskeyAdminDeleteAll(up), "POST", "/passkey/admin/delete_all", testHost,
		map[string]any{"user_id": u.ID}, bob)
	if !env.VError {
		t.Fatal("a non-superuser deleted passkeys")
	}

	admin, err := lookupAppUser(db, "admin")
	if err != nil {
		t.Fatal(err)
	}
	key, _ := createNativeSession(int(admin.ID), "admin", true, "utf-8", ";", "auto")
	adminCookie := &http.Cookie{Name: nativeSessionCookieName, Value: key}

	env = call(t, handlePasskeyAdminSetRequired(up), "POST", "/passkey/admin/set_required", testHost,
		map[string]any{"user_id": u.ID, "required": false}, adminCookie)
	if env.VError {
		t.Fatalf("superuser set_required: %s", env.VData)
	}
	if ok, _ := passkeyEnforced(db, u.ID); ok {
		t.Fatal("enforcement still on")
	}
	env = call(t, handlePasskeyAdminDeleteAll(up), "POST", "/passkey/admin/delete_all", testHost,
		map[string]any{"user_id": u.ID}, adminCookie)
	if env.VError {
		t.Fatalf("superuser delete_all: %s", env.VData)
	}
	if n, _ := countPasskeys(db, u.ID); n != 0 {
		t.Fatalf("%d passkeys left", n)
	}
}

func TestPasskeyDeleteOwnOnly(t *testing.T) {
	db, up := passkeyTestEnv(t)
	registerPasskey(t, db, up, "k")
	if err := createDjangoUser(db, "eve", "another long password"); err != nil {
		t.Fatal(err)
	}
	var id int64
	db.QueryRow(`select id from OmniDB_app_passkey`).Scan(&id)
	call(t, handlePasskeyDelete(up), "POST", "/passkey/delete", testHost, map[string]any{"id": id}, sessionCookieFor(t, db, "eve"))
	var n int
	db.QueryRow(`select count(*) from OmniDB_app_passkey`).Scan(&n)
	if n != 1 {
		t.Fatal("another user's passkey was deleted")
	}
	call(t, handlePasskeyDelete(up), "POST", "/passkey/delete", testHost, map[string]any{"id": id}, sessionCookieFor(t, db, "bob"))
	db.QueryRow(`select count(*) from OmniDB_app_passkey`).Scan(&n)
	if n != 0 {
		t.Fatal("own passkey was not deleted")
	}
}

func TestPasskeyRelyingPartyResolution(t *testing.T) {
	mk := func(host string, hdr map[string]string, tls bool) *http.Request {
		r := httptest.NewRequest("GET", "/", nil)
		r.Host = host
		for k, v := range hdr {
			r.Header.Set(k, v)
		}
		if tls {
			r.TLS = &tlsStateForTest
		}
		return r
	}
	defer func() { publicURL = "" }()
	cases := []struct {
		name         string
		req          *http.Request
		public       string
		wantID, want string
	}{
		{"localhost", mk("localhost:8080", nil, false), "", "localhost", "http://localhost:8080"},
		{"direct tls", mk("db.example.com", nil, true), "", "db.example.com", "https://db.example.com"},
		{"proxied", mk("127.0.0.1:8000", map[string]string{"X-Forwarded-Host": "omnidb.example.com", "X-Forwarded-Proto": "https"}, false), "", "omnidb.example.com", "https://omnidb.example.com"},
		{"proxied port", mk("127.0.0.1:8000", map[string]string{"X-Forwarded-Host": "omnidb.example.com:8443", "X-Forwarded-Proto": "https"}, false), "", "omnidb.example.com", "https://omnidb.example.com:8443"},
		{"public url wins", mk("127.0.0.1:8000", map[string]string{"X-Forwarded-Host": "other.example"}, false), "https://omnidb.example.com", "omnidb.example.com", "https://omnidb.example.com"},
	}
	for _, c := range cases {
		publicURL = c.public
		id, origin := passkeyRelyingParty(c.req)
		if id != c.wantID || origin != c.want {
			t.Errorf("%s: got (%s, %s), want (%s, %s)", c.name, id, origin, c.wantID, c.want)
		}
	}
	if _, err := normalizePublicURL("omnidb.example.com"); err == nil {
		t.Error("a --public-url without a scheme was accepted")
	}
	if got, _ := normalizePublicURL("https://omnidb.example.com/some/path"); got != "https://omnidb.example.com" {
		t.Errorf("normalizePublicURL = %q", got)
	}
}

func TestResetPasskeysCommand(t *testing.T) {
	db, up := passkeyTestEnv(t)
	registerPasskey(t, db, up, "k")
	u, _ := lookupAppUser(db, "bob")
	if ok, _ := passkeyEnforced(db, u.ID); !ok {
		t.Fatal("expected enforcement before reset")
	}
	if err := runResetPasskeysCommand([]string{"--reset-passkeys", "bob"}); err != nil {
		t.Fatal(err)
	}
	if ok, _ := passkeyEnforced(db, u.ID); ok {
		t.Fatal("enforcement still on after --reset-passkeys")
	}
	if n, _ := countPasskeys(db, u.ID); n != 1 {
		t.Fatalf("--reset-passkeys must keep the passkeys, have %d", n)
	}
	if err := runResetPasskeysCommand([]string{"--reset-passkeys", "nobody"}); err == nil {
		t.Fatal("unknown user accepted")
	}
	if err := runResetPasskeysCommand([]string{"--reset-passkeys", "bob", "-A"}); err == nil {
		t.Fatal("accepted in app mode")
	}
}

func TestLoginThrottleWithoutUsernameIsPerAddress(t *testing.T) {
	r := httptest.NewRequest("POST", "/", nil)
	r.RemoteAddr = "198.51.100.7:1"
	other := httptest.NewRequest("POST", "/", nil)
	other.RemoteAddr = "198.51.100.8:1"
	for i := 0; i < loginMaxFailures; i++ {
		recordLoginFailure(r, "")
	}
	if !loginThrottled(r, "") {
		t.Fatal("address not throttled")
	}
	if loginThrottled(other, "") {
		t.Fatal("another address was throttled")
	}
	if loginThrottled(other, "bob") {
		t.Fatal("anonymous failures leaked onto a username key")
	}
}

var tlsStateForTest = tls.ConnectionState{}

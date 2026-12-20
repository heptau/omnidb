package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"
)

func adminCookie(t *testing.T, db *sql.DB) *http.Cookie {
	t.Helper()
	a, err := lookupAppUser(db, "admin")
	if err != nil {
		t.Fatal(err)
	}
	key, _ := createNativeSession(int(a.ID), "admin", true, "utf-8", ";", "auto")
	return &http.Cookie{Name: nativeSessionCookieName, Value: key}
}

type inviteResult struct {
	URL       string `json:"url"`
	ExpiresAt string `json:"expires_at"`
}

func newInvite(t *testing.T, up *url.URL, admin *http.Cookie, username string) (inviteResult, string) {
	t.Helper()
	env := call(t, handleInviteNewUser(up), "POST", "/invite/new_user", testHost, map[string]any{"username": username}, admin)
	if env.VError {
		t.Fatalf("new_user: %s", env.VData)
	}
	var res inviteResult
	json.Unmarshal(env.VData, &res)
	_, token, ok := strings.Cut(res.URL, "#invite=")
	if !ok || token == "" {
		t.Fatalf("invite url %q has no token", res.URL)
	}
	return res, token
}

func inviteRegister(t *testing.T, up *url.URL, token string, a *softAuth) testEnvelope {
	t.Helper()
	c := beginCeremony2(t, handleInviteRegisterBegin(up), "/invite/register/begin", map[string]any{"token": token})
	cred := a.register(t, c.Options, testOrigin)
	return call(t, handleInviteRegisterFinish(up), "POST", "/invite/register/finish", testHost,
		map[string]any{"token": token, "session_id": c.SessionID, "name": "Phone", "credential": json.RawMessage(cred)})
}

func beginCeremony2(t *testing.T, h http.Handler, path string, body any) ceremony {
	t.Helper()
	env := call(t, h, "POST", path, testHost, body)
	if env.VError {
		t.Fatalf("%s: %s", path, env.VData)
	}
	var c ceremony
	json.Unmarshal(env.VData, &c)
	return c
}

func TestInviteFullFlow(t *testing.T) {
	db, up := passkeyTestEnv(t)
	admin := adminCookie(t, db)
	res, token := newInvite(t, up, admin, "carol")
	if !strings.HasPrefix(res.URL, testOrigin+"/omnidb_login/#invite=") {
		t.Fatalf("url = %s", res.URL)
	}

	info := call(t, handleInviteInfo(up), "POST", "/invite/info", testHost, map[string]any{"token": token})
	if info.VError || !strings.Contains(string(info.VData), "carol") {
		t.Fatalf("info: %s", info.VData)
	}

	lastSessionCookie = nil
	a := newSoftAuth(t)
	if env := inviteRegister(t, up, token, a); env.VError || env.int(t) != 0 {
		t.Fatalf("register: %s", env.VData)
	}
	if lastSessionCookie == nil {
		t.Fatal("not signed in after accepting the invitation")
	}
	if sess, ok := lookupNativeSession(lastSessionCookie.Value); !ok || sess.Username != "carol" {
		t.Fatalf("session = %+v", sess)
	}
	carol, _ := lookupAppUser(db, "carol")
	if n, _ := countPasskeys(db, carol.ID); n != 1 {
		t.Fatalf("passkeys = %d", n)
	}
	if enforced, _ := passkeyEnforced(db, carol.ID); !enforced {
		t.Fatal("passkey is not enforced for the new user")
	}

	// The passkey works for sign-in, and the link is spent.
	a.counter = 1
	if env := passkeyLogin(t, up, a, testHost, testOrigin); env.VError {
		t.Fatalf("passkey sign-in: %s", env.VData)
	}
	if env := call(t, handleInviteInfo(up), "POST", "/invite/info", testHost, map[string]any{"token": token}); !env.VError {
		t.Fatal("a used invitation still resolves")
	}
	if env := inviteRegister2(t, up, token); !env.VError {
		t.Fatal("a used invitation still starts a registration")
	}
}

func inviteRegister2(t *testing.T, up *url.URL, token string) testEnvelope {
	t.Helper()
	return call(t, handleInviteRegisterBegin(up), "POST", "/invite/register/begin", testHost, map[string]any{"token": token})
}

func TestInviteNeedsSuperuser(t *testing.T) {
	db, up := passkeyTestEnv(t)
	bob := sessionCookieFor(t, db, "bob")
	if env := call(t, handleInviteNewUser(up), "POST", "/invite/new_user", testHost, map[string]any{"username": "x"}, bob); !env.VError {
		t.Fatal("a non-superuser invited a user")
	}
	u, _ := lookupAppUser(db, "bob")
	if env := call(t, handleInviteCreate(up), "POST", "/invite/create", testHost, map[string]any{"user_id": u.ID}, bob); !env.VError {
		t.Fatal("a non-superuser created an invite link")
	}
	if _, err := lookupAppUser(db, "x"); err == nil {
		t.Fatal("user was created")
	}
}

func TestInviteRejectsBadTokensAndDuplicates(t *testing.T) {
	db, up := passkeyTestEnv(t)
	admin := adminCookie(t, db)
	if env := call(t, handleInviteInfo(up), "POST", "/invite/info", testHost, map[string]any{"token": "nope"}); !env.VError {
		t.Fatal("unknown token accepted")
	}
	if env := call(t, handleInviteNewUser(up), "POST", "/invite/new_user", testHost, map[string]any{"username": "bob"}, admin); !env.VError {
		t.Fatal("an existing user name was accepted")
	}
	for _, bad := range []string{"", "   ", "a\nb"} {
		if env := call(t, handleInviteNewUser(up), "POST", "/invite/new_user", testHost, map[string]any{"username": bad}, admin); !env.VError {
			t.Fatalf("user name %q accepted", bad)
		}
	}
}

func TestInviteExpiresAndIsReplaced(t *testing.T) {
	db, up := passkeyTestEnv(t)
	admin := adminCookie(t, db)
	_, first := newInvite(t, up, admin, "dave")

	// A new link for the same user replaces the old one.
	dave, _ := lookupAppUser(db, "dave")
	env := call(t, handleInviteCreate(up), "POST", "/invite/create", testHost, map[string]any{"user_id": dave.ID}, admin)
	var res inviteResult
	json.Unmarshal(env.VData, &res)
	_, second, _ := strings.Cut(res.URL, "#invite=")
	if e := call(t, handleInviteInfo(up), "POST", "/invite/info", testHost, map[string]any{"token": first}); !e.VError {
		t.Fatal("the replaced invitation still works")
	}
	if e := call(t, handleInviteInfo(up), "POST", "/invite/info", testHost, map[string]any{"token": second}); e.VError {
		t.Fatalf("new invitation: %s", e.VData)
	}

	// Expired.
	db.Exec(`update OmniDB_app_invite set expires_at = ?`, timeStamp(time.Now().Add(-time.Minute)))
	if e := call(t, handleInviteInfo(up), "POST", "/invite/info", testHost, map[string]any{"token": second}); !e.VError {
		t.Fatal("an expired invitation works")
	}
}

func TestInviteStoresOnlyTheTokenHash(t *testing.T) {
	db, up := passkeyTestEnv(t)
	_, token := newInvite(t, up, adminCookie(t, db), "erin")
	var stored string
	db.QueryRow(`select token_hash from OmniDB_app_invite`).Scan(&stored)
	if stored == token || stored != inviteTokenHash(token) {
		t.Fatalf("stored %q", stored)
	}
}

func TestInviteDisabledInAppMode(t *testing.T) {
	_, up := passkeyTestEnv(t)
	appToken = "app-token"
	for path, h := range map[string]http.Handler{
		"/invite/info":            handleInviteInfo(up),
		"/invite/register/begin":  handleInviteRegisterBegin(up),
		"/invite/register/finish": handleInviteRegisterFinish(up),
		"/invite/new_user":        handleInviteNewUser(up),
		"/invite/create":          handleInviteCreate(up),
	} {
		env := call(t, h, "POST", path, testHost, nil)
		if env.VError || env.int(t) != -2 {
			t.Errorf("%s in app mode: %s", path, env.VData)
		}
	}
}

func TestInviteDeletedWithUser(t *testing.T) {
	db, up := passkeyTestEnv(t)
	newInvite(t, up, adminCookie(t, db), "frank")
	u, _ := lookupAppUser(db, "frank")
	if err := deleteUserCascade(db, u.ID); err != nil {
		t.Fatal(err)
	}
	var n int
	db.QueryRow(`select count(*) from OmniDB_app_invite`).Scan(&n)
	if n != 0 {
		t.Fatal("invitations left after the user was deleted")
	}
}

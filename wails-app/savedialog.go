package main

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// saveDialogRequest/Response mirror go-server/export_save_dialog.go's relay
// payload — kept as their own pair here since nothing else needs these
// types.
type saveDialogRequest struct {
	SrcPath       string `json:"srcPath"`
	SuggestedName string `json:"suggestedName"`
}

type saveDialogResponse struct {
	Path  string `json:"path"`
	Error string `json:"error"`
}

// startSaveDialogServer runs a tiny loopback-only HTTP server that lets
// go-server ask this process to do things only the Wails shell process can:
// show a native "Save As" dialog and copy a file there on its behalf
// (/save-file), open a URL in the system's default browser (/open-url, see
// openurl.go), read one password entry out of the .pgpass file the user has
// granted access to (/pgpass-resolve) or show a native "Open" dialog to
// grant that access in the first place (/pgpass-grant, both in
// pgpassdialog.go), show that same dialog and list every entry in the
// picked file for bulk import (/pgpass-import, see pgpassimport.go), sign
// an AWS IAM database token with the user's AWS profile, check or grant
// access to their ~/.aws folder for that (/aws-token, /aws-config-status,
// /aws-config-grant, see awsiam.go), or
// report the signed-in user's UI language so the native menu bar can be
// rebuilt in it (/notify-language, see menu_i18n.go), or retitle the native
// window to match whichever section the left rail currently has active
// (/notify-title, see go-server/notify_title.go — unlike the language,
// fired on every client-side section switch, not just once per page
// render). This exists only because of a Wails limitation:
// window.go/window.runtime are injected exclusively into pages served by
// Wails' own asset server (see pkg/assetserver/assetserver.go);
// workspace.html is served entirely by go-server via a full top-level
// navigation (see AGENTS.md's "Wails migration" notes and menu.go's execJS
// switch, which hit the exact same limitation from the other direction),
// so it never gets that bridge and can never call a bound Go method
// directly — this HTTP hop is the only way for it to reach this process at
// all. Loopback-only binding is not a trust boundary on its own — any other
// local process or OS user can connect to 127.0.0.1, and any web page in the
// user's browser can fire blind "simple" POSTs at it (or read responses via
// DNS rebinding) — while /pgpass-resolve hands out a plaintext password. So
// every request must carry a per-launch random secret that only go-server
// receives (via OMNIDB_RELAY_TOKEN, see backend.go and
// go-server/shell_relay.go), plus a matching Host header and POST method;
// see requireRelayAuth.
func (a *App) startSaveDialogServer() error {
	token, err := newRelayToken()
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}

	mux := http.NewServeMux()
	mux.HandleFunc("/save-file", a.handleSaveDialogRequest)
	mux.HandleFunc("/open-url", a.handleOpenURLRequest)
	mux.HandleFunc("/pgpass-resolve", a.handlePgpassResolveRequest)
	mux.HandleFunc("/pgpass-grant", a.handlePgpassGrantRequest)
	mux.HandleFunc("/pgpass-import", a.handlePgpassImportRequest)
	mux.HandleFunc("/aws-token", a.handleAWSTokenRequest)
	mux.HandleFunc("/aws-config-status", a.handleAWSConfigStatusRequest)
	mux.HandleFunc("/aws-config-grant", a.handleAWSConfigGrantRequest)
	mux.HandleFunc("/vcs", a.handleVCSRequest)
	mux.HandleFunc("/notify-language", a.handleNotifyLanguageRequest)
	mux.HandleFunc("/notify-title", a.handleNotifyTitleRequest)

	a.relayToken = token
	a.saveDialogAddr = listener.Addr().String()
	server := &http.Server{
		Handler:           requireRelayAuth(a.saveDialogAddr, token, mux),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go server.Serve(listener)
	return nil
}

// newRelayToken returns 32 random bytes, hex-encoded.
func newRelayToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// relayMaxBodyBytes caps every relay request body — go-server only ever
// sends small JSON payloads here.
const relayMaxBodyBytes = 64 << 10

// relayMaxVCSBodyBytes is the larger cap of /vcs, which carries whole
// snippet and definition files.
const relayMaxVCSBodyBytes = 64 << 20

// requireRelayAuth rejects anything that isn't a POST to exactly this
// listener's host:port carrying "Authorization: Bearer <token>". The custom
// header also forces a CORS preflight for any browser-originated request,
// which this server never answers, so cross-site pages can't reach the
// handlers at all.
func requireRelayAuth(addr, token string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if r.Method != http.MethodPost || r.Host != addr || !ok ||
			subtle.ConstantTimeCompare([]byte(got), []byte(token)) != 1 {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		limit := int64(relayMaxBodyBytes)
		if r.URL.Path == "/vcs" {
			limit = relayMaxVCSBodyBytes
		}
		r.Body = http.MaxBytesReader(w, r.Body, limit)
		next.ServeHTTP(w, r)
	})
}

func (a *App) handleSaveDialogRequest(w http.ResponseWriter, r *http.Request) {
	var req saveDialogRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeSaveDialogError(w, err.Error())
		return
	}

	dst, err := wailsruntime.SaveFileDialog(a.ctx, wailsruntime.SaveDialogOptions{
		DefaultFilename: req.SuggestedName,
		Title:           "Save Exported File",
	})
	if err != nil {
		writeSaveDialogError(w, err.Error())
		return
	}
	if dst == "" {
		// User cancelled the dialog — not an error.
		writeSaveDialogJSON(w, saveDialogResponse{})
		return
	}

	root, relSrcPath, err := validateSaveDialogSrcPath(req.SrcPath)
	if err != nil {
		writeSaveDialogError(w, err.Error())
		return
	}
	defer root.Close()

	if err := copySaveDialogFile(root, relSrcPath, dst); err != nil {
		writeSaveDialogError(w, err.Error())
		return
	}
	writeSaveDialogJSON(w, saveDialogResponse{Path: dst})
}

// validateSaveDialogSrcPath confirms srcPath falls inside go-server's own
// export temp directory before it's ever handed to os.Open — defense in
// depth on top of requireRelayAuth: even an authenticated caller shouldn't
// be trusted to have done this same check in export_save_dialog.go before
// relaying the request. Independently
// re-deriving the expected directory (rather than trusting a caller-
// supplied one) means a malicious request still can't walk srcPath outside
// the one directory this relay is meant to ever read from.
//
// Returns an os.Root rooted at that directory plus the path relative to it,
// rather than a cleaned absolute path — the caller opens the file through
// root.Open(rel), so containment is enforced by the OS/runtime on every
// path component (including symlinks), not just by a string comparison
// against the request-controlled value. That also makes the sanitization
// visible to static analysis: a string-based check (filepath.Rel plus a
// ".." prefix test) still leaves the request-controlled string itself
// flowing into the sink, which CodeQL's go/sql-injection-style dataflow
// keeps flagging even though the check is correct at runtime — same class
// of gap as go-server's sqliteVerifiedTableName comment describes, fixed
// here the same way that fix uses: don't hand the sink the tainted value at
// all, hand it something the containment check itself produced.
func validateSaveDialogSrcPath(srcPath string) (*os.Root, string, error) {
	tempDir, err := exportTempDir()
	if err != nil {
		return nil, "", err
	}
	root, err := os.OpenRoot(tempDir)
	if err != nil {
		return nil, "", err
	}
	cleanPath := filepath.Clean(srcPath)
	rel, err := filepath.Rel(tempDir, cleanPath)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		root.Close()
		return nil, "", fmt.Errorf("invalid export path")
	}
	return root, rel, nil
}

// appHomeDir mirrors go-server/homedir.go's resolveHomeDir for the one mode
// this process ever launches go-server in: startBackend always appends "-A"
// (see backend.go), so the "app mode" branch (~/.omnidb/omnidb-app, or an
// explicit -d/--homedir override) is the only case that can ever apply here
// — go-server's own home-dir resolution isn't reachable from this separate
// module, so this recomputes the same path from the same os.Args instead of
// importing it. Shared by exportTempDir below and legacydata.go's migration
// flow, both of which need to agree with go-server on exactly this path.
func appHomeDir() (string, error) {
	dir := homeDirFlag(os.Args[1:])
	if dir == "" {
		base, err := os.UserHomeDir()
		if err != nil {
			return "", err
		}
		dir = filepath.Join(base, ".omnidb", "omnidb-app")
	}
	return dir, nil
}

// exportTempDir mirrors appdb.go's resolveTempDir — see appHomeDir's comment
// for why this is recomputed rather than imported.
func exportTempDir() (string, error) {
	dir, err := appHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "temp"), nil
}

// homeDirFlag mirrors go-server/homedir.go's own flag parsing for -d/--homedir.
func homeDirFlag(args []string) string {
	for i, a := range args {
		if a == "-d" || a == "--homedir" {
			if i+1 < len(args) {
				return args[i+1]
			}
		}
		if v, ok := strings.CutPrefix(a, "--homedir="); ok {
			return v
		}
	}
	return ""
}

func copySaveDialogFile(root *os.Root, relSrcPath, dstPath string) error {
	src, err := root.Open(relSrcPath)
	if err != nil {
		return err
	}
	defer src.Close()

	out, err := os.Create(dstPath)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, src); err != nil {
		out.Close()
		return err
	}
	// A full or network disk can report the failed write only here.
	return out.Close()
}

func writeSaveDialogError(w http.ResponseWriter, msg string) {
	writeSaveDialogJSON(w, saveDialogResponse{Error: msg})
}

func writeSaveDialogJSON(w http.ResponseWriter, resp saveDialogResponse) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(resp)
}

// notifyLanguageRequest mirrors go-server/notify_language.go's relay
// payload — kept as its own type here since nothing else needs it.
type notifyLanguageRequest struct {
	Lang string `json:"lang"`
}

// handleNotifyLanguageRequest rebuilds and live-swaps the native menu bar
// whenever go-server reports the signed-in user's resolved UI language —
// called once per workspace page render (see go-server/workspace_page.go),
// which covers both the very first page load after sign-in and the
// window.location.reload() that follows a language change in Settings (see
// go-server/frontend/src/header_actions.js's changeLanguagePreference).
// Skips the rebuild entirely when the language hasn't actually changed,
// since this fires on every workspace page load, not just language changes.
func (a *App) handleNotifyLanguageRequest(w http.ResponseWriter, r *http.Request) {
	var req notifyLanguageRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}

	lang := normalizeMenuLang(req.Lang)
	if lang == a.currentLang() {
		w.WriteHeader(http.StatusOK)
		return
	}
	a.setLang(lang)
	wailsruntime.MenuSetApplicationMenu(a.ctx, a.buildMenu(lang))
	w.WriteHeader(http.StatusOK)
}

// notifyTitleRequest mirrors go-server/notify_title.go's relay payload —
// kept as its own type here since nothing else needs it.
type notifyTitleRequest struct {
	Title string `json:"title"`
}

// handleNotifyTitleRequest sets the native window title to whatever
// go-server's JS last reported — this is the one Wails runtime call that
// section_switcher.js can never reach directly (see startSaveDialogServer's
// comment), so every section switch relays through here instead.
func (a *App) handleNotifyTitleRequest(w http.ResponseWriter, r *http.Request) {
	var req notifyTitleRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	wailsruntime.WindowSetTitle(a.ctx, req.Title)
	w.WriteHeader(http.StatusOK)
}

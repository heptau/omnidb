package main

import (
	"bufio"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// serverPathEnvOverride lets developers point at a local omnidb-server
// build without needing the full Makefile packaging pipeline.
const serverPathEnvOverride = "OMNIDB_SERVER_PATH"

// resolveServerPath locates the omnidb-server binary (see go-server/)
// — the entire backend now, no Django/Python process involved anywhere
// (Fáze 8c). Ships as a plain sibling of this shell binary on every
// platform (no Resources-folder indirection needed).
func resolveServerPath() (string, error) {
	if p := os.Getenv(serverPathEnvOverride); p != "" {
		return p, nil
	}

	exePath, err := os.Executable()
	if err != nil {
		return "", fmt.Errorf("resolve executable path: %w", err)
	}

	name := "omnidb-server"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	return filepath.Join(filepath.Dir(exePath), name), nil
}

// startBackend spawns the omnidb-server process and streams its output
// back to the frontend as "backend:log" events, emitting "backend:ready"
// with the login URL once it reports it is listening (a stdout line
// starting with "http").
func (a *App) startBackend() {
	serverPath, err := resolveServerPath()
	if err != nil {
		wailsruntime.EventsEmit(a.ctx, "backend:log", fmt.Sprintf("Failed to locate OmniDB server: %v", err))
		return
	}

	// Forward any args the shell itself was launched with (e.g. `open
	// OmniDB.app --args -d /some/throwaway/dir` for isolated test runs) on
	// top of the required -A. Without this, a caller-supplied -d is
	// silently dropped and the server falls back to the real ~/.omnidb.
	args := append([]string{"-A"}, a.args...)
	cmd := exec.Command(serverPath, args...)
	hideConsoleWindow(cmd)

	// Tells go-server/export_save_dialog.go, go-server/open_external_url.go,
	// go-server/pgpass_resolve.go, go-server/pgpass_grant.go and
	// go-server/pgpass_import.go where to relay a native save-dialog /
	// open-URL / .pgpass read / .pgpass-file-picker request —
	// see savedialog.go's comment on why that hop exists. saveDialogAddr is
	// already set by the time this runs: startup (an OnStartup hook, always
	// first) starts that listener synchronously, well before FrontendReady
	// (triggered later, by JS) calls this.
	if a.saveDialogAddr != "" {
		cmd.Env = append(os.Environ(),
			"OMNIDB_SAVE_DIALOG_URL=http://"+a.saveDialogAddr+"/save-file",
			"OMNIDB_OPEN_URL=http://"+a.saveDialogAddr+"/open-url",
			"OMNIDB_PGPASS_RESOLVE_URL=http://"+a.saveDialogAddr+"/pgpass-resolve",
			"OMNIDB_PGPASS_GRANT_URL=http://"+a.saveDialogAddr+"/pgpass-grant",
			"OMNIDB_PGPASS_IMPORT_URL=http://"+a.saveDialogAddr+"/pgpass-import",
			"OMNIDB_AWS_TOKEN_URL=http://"+a.saveDialogAddr+"/aws-token",
			"OMNIDB_AWS_STATUS_URL=http://"+a.saveDialogAddr+"/aws-config-status",
			"OMNIDB_AWS_GRANT_URL=http://"+a.saveDialogAddr+"/aws-config-grant",
			"OMNIDB_VCS_URL=http://"+a.saveDialogAddr+"/vcs",
			"OMNIDB_NOTIFY_LANGUAGE_URL=http://"+a.saveDialogAddr+"/notify-language",
			"OMNIDB_NOTIFY_TITLE_URL=http://"+a.saveDialogAddr+"/notify-title",
			"OMNIDB_RELAY_TOKEN="+a.relayToken,
		)
	}

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		wailsruntime.EventsEmit(a.ctx, "backend:log", fmt.Sprintf("Failed to attach OmniDB server stdout: %v", err))
		return
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		wailsruntime.EventsEmit(a.ctx, "backend:log", fmt.Sprintf("Failed to attach OmniDB server stderr: %v", err))
		return
	}

	if err := cmd.Start(); err != nil {
		wailsruntime.EventsEmit(a.ctx, "backend:log", fmt.Sprintf("Failed to start OmniDB server: %v", err))
		return
	}
	a.server = cmd

	go a.streamServerOutput(stderr, false)
	go a.streamServerOutput(stdout, true)
}

// streamServerOutput forwards the server's output to the frontend as
// "backend:log" events. Once the ready line (starting with "http") appears,
// it's emitted as "backend:ready" instead of being logged verbatim — it
// carries a one-time login token (see go-server/main.go's run()) that must
// not be displayed, only navigated to.
func (a *App) streamServerOutput(pipe io.Reader, watchForReadyURL bool) {
	scanner := bufio.NewScanner(pipe)
	readySeen := false
	for scanner.Scan() {
		line := scanner.Text()

		if watchForReadyURL && !readySeen && strings.HasPrefix(line, "http") {
			// Only the first such line counts, and only if it points at
			// go-server's own loopback listener — anything else printing a
			// URL to stdout later (a library, a debug print) must not be able
			// to navigate this window, which carries the Wails bridge until
			// it navigates away, or redirect stopBackend's shutdown request.
			u, err := url.Parse(line)
			if err != nil || u.Scheme != "http" || u.Hostname() != "127.0.0.1" {
				continue
			}
			readySeen = true
			a.backendMu.Lock()
			a.backendURL = u.Scheme + "://" + u.Host
			a.backendMu.Unlock()
			wailsruntime.EventsEmit(a.ctx, "backend:log", "Opening OmniDB...")
			wailsruntime.EventsEmit(a.ctx, "backend:ready", withConnectParam(line, a.connect.takePending()))
			continue
		}
		if watchForReadyURL && strings.HasPrefix(line, "http") {
			// Never echo a later URL line either — same token-leak reasoning
			// as the ready line itself.
			continue
		}

		wailsruntime.EventsEmit(a.ctx, "backend:log", line)
	}
	// Scan stops at a line over its 64 KB limit. Keep draining, or the server
	// would block on its next write once the pipe is full.
	_, _ = io.Copy(io.Discard, pipe)
}

// stopBackend asks omnidb-server to shut down gracefully over loopback
// HTTP (see go-server/main.go's handleShutdown) and waits for it to exit,
// falling back to Process.Kill() only if that request fails or the process
// doesn't exit within a few seconds — gives the HTTP server a chance to
// finish in-flight requests and close its listener cleanly instead of
// always going straight to an uncatchable SIGKILL.
func (a *App) stopBackend() {
	if a.server == nil || a.server.Process == nil {
		return
	}

	a.backendMu.Lock()
	backendURL := a.backendURL
	a.backendMu.Unlock()

	if backendURL != "" {
		client := http.Client{Timeout: 2 * time.Second}
		req, _ := http.NewRequest(http.MethodPost, backendURL+"/internal/shutdown/", nil)
		req.Header.Set("Authorization", "Bearer "+a.relayToken)
		if resp, err := client.Do(req); err == nil && resp.StatusCode == http.StatusOK {
			resp.Body.Close()
			done := make(chan struct{})
			go func() {
				_, _ = a.server.Process.Wait()
				close(done)
			}()
			select {
			case <-done:
				return
			case <-time.After(5 * time.Second):
				// Fall through to the force-kill below — omnidb-server
				// accepted the request but didn't exit in time.
			}
		}
	}

	_ = a.server.Process.Kill()
}

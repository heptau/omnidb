package main

import (
	"encoding/json"
	"net/url"
	"strings"
	"sync"

	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"
)

// Opening a database from a URL: `OmniDB --connect postgresql://...`, a bare
// URL argument, or the omnidb:// scheme the OS hands over (macOS Launch
// Services, a Windows registry entry, a Linux .desktop handler). The shell
// only carries the URL to the page; go-server's /resolve_connect_url/ and
// the frontend (connect_url.js) decide what to do with it.

// connectURLSchemes lists the URL schemes recognised as a database URL when
// given as a bare argument (go-server/connect_url.go has the same set).
var connectURLSchemes = []string{
	"omnidb", "postgresql", "postgres", "pgsql", "mysql", "mariadb",
	"sqlserver", "mssql", "oracle", "firebird", "sqlite", "sqlite3",
}

func isConnectURL(arg string) bool {
	i := strings.Index(arg, ":")
	if i <= 0 {
		return false
	}
	scheme := strings.ToLower(arg[:i])
	for _, s := range connectURLSchemes {
		if scheme == s {
			return true
		}
	}
	return false
}

// extractConnectURL pulls the database URL out of a command line (without the
// program name) and returns the remaining arguments, which go on to the
// server untouched. Recognised: --connect URL, --connect=URL and a bare
// database URL. The first one wins; any later ones are dropped, so a stray URL
// never reaches the server's flag parser.
func extractConnectURL(args []string) (connect string, rest []string) {
	for i := 0; i < len(args); i++ {
		a := args[i]
		switch {
		case a == "--connect" || a == "-connect":
			if i+1 < len(args) {
				if connect == "" {
					connect = args[i+1]
				}
				i++
			}
		case strings.HasPrefix(a, "--connect="):
			if connect == "" {
				connect = strings.TrimPrefix(a, "--connect=")
			}
		case isConnectURL(a):
			if connect == "" {
				connect = a
			}
		default:
			rest = append(rest, a)
		}
	}
	return connect, rest
}

// connectState is the App's hand-off between "a URL arrived" and "the page can
// take it".
type connectState struct {
	mu      sync.Mutex
	pending string // arrived before the workspace page existed
}

func (c *connectState) setPending(u string) {
	c.mu.Lock()
	c.pending = u
	c.mu.Unlock()
}

func (c *connectState) takePending() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	u := c.pending
	c.pending = ""
	return u
}

// withConnectParam appends the connect parameter to the login URL, which
// carries it through the redirect to the workspace page.
func withConnectParam(loginURL, connect string) string {
	if connect == "" {
		return loginURL
	}
	sep := "?"
	if strings.Contains(loginURL, "?") {
		sep = "&"
	}
	return loginURL + sep + "connect=" + url.QueryEscape(connect)
}

// deliverScript is the JavaScript that hands a URL to a page that is already
// running. It retries for up to 30 s, since the workspace may still be
// starting; the URL is JSON-encoded so it cannot break out of the string.
func deliverScript(connect string) string {
	enc, _ := json.Marshal(connect)
	return `(function(u,n){function go(){` +
		`if(window.openConnectURLFromShell&&window.v_connTabControl&&v_connTabControl.tag&&v_connTabControl.tag.createConnTab){window.openConnectURLFromShell(u);}` +
		`else if(n-->0){setTimeout(go,500);}}go();})(` + string(enc) + `,60);`
}

// openConnectURL is called when a URL arrives while the app is running (a
// second launch, or the OS opening an omnidb:// link): before the backend is
// up it waits for the login URL, afterwards it goes straight to the page.
func (a *App) openConnectURL(connect string) {
	if connect == "" {
		return
	}
	a.backendMu.Lock()
	ready := a.backendURL != ""
	a.backendMu.Unlock()
	// a.ctx is nil until OnStartup: a macOS URL event can beat it.
	if !ready || a.ctx == nil {
		a.connect.setPending(connect)
		return
	}
	a.bringToFront()
	wailsruntime.WindowExecJS(a.ctx, deliverScript(connect))
}

func (a *App) bringToFront() {
	wailsruntime.WindowUnminimise(a.ctx)
	wailsruntime.WindowShow(a.ctx)
}

package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
)

// "Open a database from a URL": omnidb://connect?url=<postgresql://...>, a bare
// postgresql://... URL (CLI argument, web ?connect= parameter) or any other
// supported scheme. resolve_connect_url parses it and either names the saved
// connection that already matches (the UI then just opens it) or returns the
// fields to pre-fill the new-connection form with.

// connectURLForm holds the new-connection form fields derived from a URL, in
// the same vocabulary as save_connection's request.
type connectURLForm struct {
	Type       string `json:"type"`
	Server     string `json:"server"`
	Port       string `json:"port"`
	Database   string `json:"database"`
	User       string `json:"user"`
	Password   string `json:"password"`
	Title      string `json:"title"`
	ConnString string `json:"connstring"`
}

var connectURLSchemes = map[string]string{
	"postgresql": "postgresql", "postgres": "postgresql", "pgsql": "postgresql",
	"mysql":     "mysql",
	"mariadb":   "mariadb",
	"sqlserver": "mssql", "mssql": "mssql",
	"oracle":   "oracle",
	"firebird": "firebird",
	"sqlite":   "sqlite", "sqlite3": "sqlite", "file": "sqlite",
}

var connectURLDefaultPorts = map[string]string{
	"postgresql": "5432", "mysql": "3306", "mariadb": "3306",
	"mssql": "1433", "oracle": "1521", "firebird": "3050",
}

const maxConnectURLLength = 4096

// parseConnectURL turns a connect URL into form fields. An omnidb:// wrapper
// is unwrapped first.
func parseConnectURL(raw string) (*connectURLForm, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" || len(raw) > maxConnectURLLength {
		return nil, errors.New("invalid connection URL")
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" {
		return nil, errors.New("invalid connection URL")
	}
	if strings.EqualFold(u.Scheme, "omnidb") {
		inner := u.Query().Get("url")
		if inner == "" {
			return nil, errors.New("invalid connection URL")
		}
		if strings.HasPrefix(strings.ToLower(inner), "omnidb:") {
			return nil, errors.New("invalid connection URL")
		}
		return parseConnectURL(inner)
	}
	tech, ok := connectURLSchemes[strings.ToLower(u.Scheme)]
	if !ok {
		return nil, errors.New("unsupported database URL scheme: " + u.Scheme)
	}

	f := &connectURLForm{Type: tech}
	if tech == "sqlite" {
		path := u.Path
		if u.Host != "" && u.Host != "localhost" {
			path = u.Host + u.Path
		}
		if path == "" {
			return nil, errors.New("missing SQLite file path")
		}
		f.Database = path
		f.Title = path[strings.LastIndexAny(path, `/\`)+1:]
		return f, nil
	}

	f.Server = u.Hostname()
	f.Port = u.Port()
	f.Database = strings.TrimPrefix(u.Path, "/")
	if u.User != nil {
		f.User = u.User.Username()
		f.Password, _ = u.User.Password()
	}
	if f.Server == "" {
		return nil, errors.New("missing host in connection URL")
	}
	title := f.Server
	if f.Database != "" {
		title += "/" + f.Database
	}
	if f.User != "" {
		title = f.User + "@" + title
	}
	f.Title = title
	// Extra parameters (sslmode, ...) only have a home in a PostgreSQL
	// connection string; the other engines' discrete fields drop them. In
	// connection-string mode the discrete fields stay blank, same as a
	// connection created by hand with only a connection string.
	if tech == "postgresql" && u.RawQuery != "" {
		f.ConnString = raw
		f.Server, f.Port, f.Database, f.User, f.Password = "", "", "", "", ""
	}
	return f, nil
}

// connectionEndpoint returns the host, port, user and database a saved
// connection actually points at (falling back to its connection string when
// the discrete fields are blank), with the engine's default port filled in.
func connectionEndpoint(c appConnection) (server, port, user, database string) {
	server, port, user, database = c.Server, c.Port, c.Username, c.Database
	if server == "" && c.ConnString != "" {
		if u, err := url.Parse(c.ConnString); err == nil {
			server, port = u.Hostname(), u.Port()
			user, database = "", strings.TrimPrefix(u.Path, "/")
			if u.User != nil {
				user = u.User.Username()
			}
		}
	}
	if port == "" {
		port = connectURLDefaultPorts[c.Technology]
	}
	return
}

// matchSavedConnection finds the connection userID can use that points at the
// same engine, host, port, database and (when the URL names one) user. The
// password is never compared. The user's own connections win over public ones.
func matchSavedConnection(conns []appConnection, userID int64, raw string) (int64, bool) {
	f, err := parseConnectURL(raw)
	if err != nil {
		return 0, false
	}
	wantServer, wantPort, wantUser, wantDB := f.Server, f.Port, f.User, f.Database
	if f.ConnString != "" {
		if u, err := url.Parse(f.ConnString); err == nil {
			wantServer, wantPort = u.Hostname(), u.Port()
			wantDB = strings.TrimPrefix(u.Path, "/")
			if u.User != nil {
				wantUser = u.User.Username()
			}
		}
	}
	if wantPort == "" {
		wantPort = connectURLDefaultPorts[f.Type]
	}
	var publicMatch int64
	for _, c := range conns {
		if c.Technology != f.Type || c.Technology == "terminal" {
			continue
		}
		server, port, user, database := connectionEndpoint(c)
		if f.Type == "sqlite" {
			if database != f.Database {
				continue
			}
		} else {
			if !strings.EqualFold(server, wantServer) || port != wantPort || database != wantDB {
				continue
			}
			if wantUser != "" && user != wantUser {
				continue
			}
		}
		if c.OwnerID == userID {
			return c.ID, true
		}
		if c.Public && publicMatch == 0 {
			publicMatch = c.ID
		}
	}
	return publicMatch, publicMatch != 0
}

type resolveConnectURLRequest struct {
	URL string `json:"url"`
}

// handleResolveConnectURL answers {"status":"found","conn_id":N} for a URL a
// saved connection already covers and {"status":"new","form":{...}} otherwise.
func handleResolveConnectURL(upstream *url.URL) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		raw, err := readFormData(r)
		if err != nil || raw == "" {
			writeBadRequest(w)
			return
		}
		var req resolveConnectURLRequest
		if err := json.Unmarshal([]byte(raw), &req); err != nil {
			writeBadRequest(w)
			return
		}
		db, who, ok := resolveAppDBRequest(w, r, upstream)
		if !ok {
			return
		}
		defer db.Close()

		form, err := parseConnectURL(req.URL)
		if err != nil {
			writeEnvelope(w, err.Error(), true, -1)
			return
		}
		conns, err := fetchConnectionsWithTemporary(db, int64(who.UserID))
		if err != nil {
			writeDatabaseError(w, err.Error())
			return
		}
		if id, ok := matchSavedConnection(conns, int64(who.UserID), req.URL); ok {
			writeEnvelope(w, map[string]any{"status": "found", "conn_id": id}, false, -1)
			return
		}
		writeEnvelope(w, map[string]any{"status": "new", "form": form}, false, -1)
	}
}

// connectQuerySuffix returns "?connect=<escaped>" when r carries a (sane)
// connect parameter, else "" -- appended to the redirects between "/", the
// login page and /workspace/ so the URL survives them.
func connectQuerySuffix(r *http.Request) string {
	v := r.URL.Query().Get("connect")
	if v == "" || len(v) > maxConnectURLLength {
		return ""
	}
	return "?connect=" + url.QueryEscape(v)
}

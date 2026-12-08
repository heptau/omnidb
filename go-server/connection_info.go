package main

import (
	"database/sql"
	"errors"
	"net/url"
	"strconv"
)

// ConnectionInfo mirrors the JSON shape Django's internal/connection view
// used to return (OmniDB_app/views/internal.py) — kept unchanged even
// though resolveConnection no longer calls that endpoint, since every
// existing native route already consumes this exact struct shape.
type ConnectionInfo struct {
	Found      bool   `json:"found"`
	Technology string `json:"technology"`
	Server     string `json:"server"`
	Port       string `json:"port"`
	Database   string `json:"database"`
	Username   string `json:"username"`
	Password   string `json:"password"`
	Alias      string `json:"alias"`
	Public     bool   `json:"public"`
	ConnString string `json:"connstring"`
	// AWS IAM database authentication -- see aws_iam_auth.go.
	AuthMethod         string `json:"-"`
	AWSRegion          string `json:"-"`
	AWSProfile         string `json:"-"`
	AWSAccessKeyID     string `json:"-"`
	AWSSecretAccessKey string `json:"-"`
	// IAMEndpointHost/Port are the real database endpoint an IAM token is
	// signed for, set only when Server/Port point at an SSH tunnel's local
	// end instead (see awsIAMEndpoint).
	IAMEndpointHost string `json:"-"`
	IAMEndpointPort string `json:"-"`
	// OAuth token authentication -- see oauth_auth.go.
	OAuth       oauthConfig `json:"-"`
	OAuthSecret string      `json:"-"`
	// ReadOnly: writes through this connection are refused (readonly.go).
	ReadOnly bool `json:"-"`
}

// resolveConnection resolves the raw saved-connection row behind a
// p_database_index directly against Django's own app database (see
// appdb_connections.go's fetchConnectionByID) — no HTTP round trip to
// Django anymore. Go opens its own native driver connection from this
// instead of reusing Django's in-memory OmniDatabase instances.
//
// Before Fáze 8b this was a direct Go-as-HTTP-client call to Django's
// /internal/connection/ bridge, on the hot path of every single query/
// console/edit-data/export/terminal request — the last such per-request
// bridge call remaining after native long-polling removed
// queueResponseOnDjango's. Replicates the exact same ownership check
// Django's own view did (Q(user=request.user) | Q(public=True), mirroring
// Session.RefreshDatabaseList()) since fetchConnectionByID itself
// deliberately doesn't filter by owner (it's shared with the terminal/
// tunnel route, which resolves a different, already-trusted id).
func resolveConnection(upstream *url.URL, cookieHeader string, connID string) (*ConnectionInfo, error) {
	who, err := resolveIdentity(upstream, cookieHeader)
	if err != nil || !who.Authenticated {
		return &ConnectionInfo{Found: false}, nil
	}

	id, err := strconv.ParseInt(connID, 10, 64)
	if err != nil {
		return &ConnectionInfo{Found: false}, nil
	}

	db, err := openAppDB(upstream)
	if err != nil {
		return nil, err
	}
	defer db.Close()

	c, err := fetchConnectionByID(db, id)
	if err == sql.ErrNoRows {
		return &ConnectionInfo{Found: false}, nil
	}
	if err != nil {
		return nil, err
	}
	if c.OwnerID != int64(who.UserID) && !c.Public {
		return &ConnectionInfo{Found: false}, nil
	}
	touchConnection(id)
	if c.Technology == "sqlite" && !sqliteAllowedFor(who) {
		return nil, errSQLiteRestricted
	}

	info := connectionInfoFromApp(c)
	if err := checkAWSIAMAllowed(info, who); err != nil {
		return nil, err
	}
	if err := checkOAuthAllowed(info, who); err != nil {
		return nil, err
	}
	return info, nil
}

// connectionInfoFromApp is the ConnectionInfo of a saved connection row.
func connectionInfoFromApp(c *appConnection) *ConnectionInfo {
	return &ConnectionInfo{
		Found:              true,
		Technology:         c.Technology,
		Server:             c.Server,
		Port:               c.Port,
		Database:           c.Database,
		Username:           c.Username,
		Password:           c.Password,
		Alias:              c.Alias,
		Public:             c.Public,
		ConnString:         c.ConnString,
		AuthMethod:         c.AuthMethod,
		AWSRegion:          c.AWSRegion,
		AWSProfile:         c.AWSProfile,
		AWSAccessKeyID:     c.AWSAccessKeyID,
		AWSSecretAccessKey: c.AWSSecretAccessKey,
		OAuth:              c.OAuth,
		OAuthSecret:        c.OAuthSecret,
		ReadOnly:           c.ReadOnly,
	}
}

// errSQLiteRestricted is returned for a non-superuser's SQLite connection
// on a multi-user server — see sqliteAllowedFor.
var errSQLiteRestricted = errors.New("SQLite connections are restricted to superusers on a multi-user OmniDB server")

// sqliteAllowedFor reports whether who may open SQLite connections. In
// server mode a SQLite "connection" reads and writes files on the server
// itself with OmniDB's own OS privileges, so it's a superuser-only
// capability there; desktop mode has one user and no such boundary.
func sqliteAllowedFor(who *WhoAmI) bool {
	return appToken != "" || who.SuperUser
}

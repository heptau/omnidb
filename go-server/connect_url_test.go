package main

import (
	"testing"
	"time"
)

func TestParseConnectURL(t *testing.T) {
	f, err := parseConnectURL("postgres://bob:p%40ss@db.example.com:6432/shop")
	if err != nil {
		t.Fatal(err)
	}
	if f.Type != "postgresql" || f.Server != "db.example.com" || f.Port != "6432" || f.Database != "shop" || f.User != "bob" || f.Password != "p@ss" || f.ConnString != "" {
		t.Fatalf("unexpected form: %+v", f)
	}

	f, err = parseConnectURL("omnidb://connect?url=" + "mysql%3A%2F%2Froot%40localhost%2Fapp")
	if err != nil || f.Type != "mysql" || f.Server != "localhost" || f.Database != "app" {
		t.Fatalf("omnidb wrapper: %+v %v", f, err)
	}

	f, err = parseConnectURL("postgresql://u@h/db?sslmode=require")
	if err != nil || f.ConnString == "" || f.Server != "" || f.Title != "u@h/db" {
		t.Fatalf("pg with params: %+v %v", f, err)
	}

	f, err = parseConnectURL("sqlite:///tmp/x/data.db")
	if err != nil || f.Type != "sqlite" || f.Database != "/tmp/x/data.db" || f.Title != "data.db" {
		t.Fatalf("sqlite: %+v %v", f, err)
	}

	for _, bad := range []string{"", "http://example.com", "postgresql://", "omnidb://connect", "omnidb://connect?url=omnidb%3A%2F%2Fconnect", "not a url"} {
		if _, err := parseConnectURL(bad); err == nil {
			t.Errorf("%q should be rejected", bad)
		}
	}
}

func TestMatchSavedConnection(t *testing.T) {
	conns := []appConnection{
		{ID: 1, OwnerID: 9, Public: true, Technology: "postgresql", Server: "db", Port: "5432", Database: "shop", Username: "bob"},
		{ID: 2, OwnerID: 7, Technology: "postgresql", Server: "DB", Port: "", Database: "shop", Username: "bob"},
		{ID: 3, OwnerID: 7, Technology: "mysql", Server: "db", Port: "3306", Database: "shop"},
		{ID: 4, OwnerID: 7, Technology: "postgresql", ConnString: "postgresql://alice@h2:5433/x?sslmode=disable"},
		{ID: 5, OwnerID: 7, Technology: "sqlite", Database: "/tmp/a.db"},
	}
	cases := []struct {
		url  string
		want int64
	}{
		{"postgresql://bob@db/shop", 2},   // own wins over public, default port, case-insensitive host
		{"postgresql://db:5432/shop", 2},  // no user in URL: user not compared
		{"postgresql://carol@db/shop", 0}, // different user
		{"mysql://db/shop", 3},
		{"postgresql://h2:5433/x", 4}, // saved via connection string
		{"sqlite:///tmp/a.db", 5},
		{"postgresql://db:5433/shop", 0},
		{"postgresql://carol@db/shop?sslmode=require", 0}, // user still compared with query parameters
		{"postgresql://bob@db/shop?sslmode=require", 2},
	}
	for _, c := range cases {
		got, ok := matchSavedConnection(conns, 7, c.url)
		if c.want == 0 && ok || c.want != 0 && (!ok || got != c.want) {
			t.Errorf("%s: got %d,%v want %d", c.url, got, ok, c.want)
		}
	}
	if id, ok := matchSavedConnection(conns[:1], 7, "postgresql://bob@db/shop"); !ok || id != 1 {
		t.Errorf("public match: %d %v", id, ok)
	}
}

func TestTemporaryConnectionLifecycle(t *testing.T) {
	withTestSecretKey(t)
	db := newConnectionOrderDB(t)
	if _, err := db.Exec(`create table OmniDB_app_tab (id integer primary key, connection_id integer)`); err != nil {
		t.Fatal(err)
	}
	for _, stmt := range []string{
		`create table OmniDB_app_queryhistory (connection_id integer)`,
		`create table OmniDB_app_consolehistory (connection_id integer)`,
		`create table OmniDB_app_monunitsconnections (connection_id integer)`,
		`create table OmniDB_app_groupconnection (connection_id integer)`,
		`create table OmniDB_app_bookmark (connection_id integer)`,
		`create table OmniDB_app_editorversion (connection_id integer)`,
		`create table OmniDB_app_schedule (id integer primary key, connection_id integer)`,
		`create table OmniDB_app_schedule_run (schedule_id integer)`,
		`create table OmniDB_app_notifychannel (connection_id integer)`,
	} {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}

	id, err := saveConnection(db, 1, saveConnectionInput{ID: -1, Technology: "postgresql", Server: "h", Alias: "tmp", Temporary: true, Public: true})
	if err != nil {
		t.Fatal(err)
	}
	has := func(user int64, withTemp bool) (found, public bool) {
		fetch := fetchConnectionsForUser
		if withTemp {
			fetch = fetchConnectionsWithTemporary
		}
		list, err := fetch(db, user)
		if err != nil {
			t.Fatal(err)
		}
		for _, c := range list {
			if c.ID == id {
				return true, c.Public
			}
		}
		return false, false
	}
	if found, _ := has(1, false); found {
		t.Fatal("temporary connection leaked into the connection list")
	}
	if found, public := has(1, true); !found || public {
		t.Fatalf("owner must see it, never public (found=%v public=%v)", found, public)
	}
	if found, _ := has(2, true); found {
		t.Fatal("another user must not see it")
	}

	// Recently used (saveConnection touches it): survives the opportunistic
	// purge, even without an OmniDB_app_tab row.
	if err := purgeTemporaryConnections(db, 1, false); err != nil {
		t.Fatal(err)
	}
	if found, _ := has(1, true); !found {
		t.Fatal("recently used temporary connection was purged")
	}
	// Idle for longer than temporaryConnectionIdle: the periodic sweep
	// (userID 0) removes it, tab row or not.
	db.Exec(`insert into OmniDB_app_tab (connection_id) values (?)`, id)
	defer func() { connectionUseNow = time.Now }()
	connectionUseNow = func() time.Time { return time.Now().Add(temporaryConnectionIdle + time.Minute) }
	if err := purgeTemporaryConnections(db, 0, false); err != nil {
		t.Fatal(err)
	}
	if found, _ := has(1, true); found {
		t.Fatal("idle temporary connection was not purged")
	}
}

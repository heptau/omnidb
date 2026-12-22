package main

import (
	"context"
	"database/sql"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/go-webauthn/webauthn/webauthn"
)

// Every statement of a schedule must run on the same connection; with no idle
// connections kept, a pool opens a new one per statement.
func TestScheduledScriptKeepsOneConnection(t *testing.T) {
	db, err := sql.Open("sqlite", filepath.Join(t.TempDir(), "x.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	db.SetMaxIdleConns(0)
	script := `create table t (a); begin; insert into t values (1); rollback; create temp table s (a); insert into s values (1)`
	if _, err := executeScheduledSQL(context.Background(), db, false, script); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := db.QueryRow(`select count(*) from t`).Scan(&n); err != nil || n != 0 {
		t.Errorf("rolled back insert left %d rows (%v)", n, err)
	}
}

func TestLoginClientAddr(t *testing.T) {
	for _, c := range []struct {
		remote string
		fwd    []string
		want   string
	}{
		{"192.0.2.1:5", []string{"198.51.100.9"}, "192.0.2.1"}, // not our proxy: header ignored
		{"127.0.0.1:5", nil, "127.0.0.1"},
		{"127.0.0.1:5", []string{"198.51.100.9"}, "198.51.100.9"},
		{"[::1]:5", []string{"10.0.0.1, 198.51.100.9"}, "198.51.100.9"}, // client-sent part ignored
		{"127.0.0.1:5", []string{"10.0.0.1", "2001:DB8::1"}, "2001:db8::1"},
		{"127.0.0.1:5", []string{"garbage"}, "127.0.0.1"},
	} {
		r := httptest.NewRequest("POST", "/sign_in/", nil)
		r.RemoteAddr = c.remote
		for _, f := range c.fwd {
			r.Header.Add("X-Forwarded-For", f)
		}
		if got := loginClientAddr(r); got != c.want {
			t.Errorf("%s %v = %q, want %q", c.remote, c.fwd, got, c.want)
		}
	}
}

func TestPasskeyChallengeFloodDropsOldest(t *testing.T) {
	passkeyChallengesMu.Lock()
	saved := passkeyChallenges
	passkeyChallenges = map[string]*passkeyChallenge{}
	base := time.Now().Add(time.Minute)
	for i := 0; i < passkeyMaxChallenges; i++ {
		id, _ := randomToken()
		passkeyChallenges[id] = &passkeyChallenge{kind: "login", expires: base.Add(time.Duration(i) * time.Millisecond)}
	}
	passkeyChallenges["oldest"] = &passkeyChallenge{kind: "login", expires: base.Add(-time.Second)}
	passkeyChallengesMu.Unlock()
	defer func() {
		passkeyChallengesMu.Lock()
		passkeyChallenges = saved
		passkeyChallengesMu.Unlock()
	}()

	id, err := storePasskeyChallenge("login", 0, &webauthn.SessionData{})
	if err != nil {
		t.Fatalf("a full store must still accept a sign-in: %v", err)
	}
	if _, ok := takePasskeyChallenge("oldest", "login", 0); ok {
		t.Error("the oldest challenge should have been dropped")
	}
	if _, ok := takePasskeyChallenge(id, "login", 0); !ok {
		t.Error("the new challenge is missing")
	}
}

func TestOAuthRedirectMustStayHTTPS(t *testing.T) {
	leaked := false
	target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { leaked = true }))
	defer target.Close()
	for url, ok := range map[string]bool{"http://idp.example/token": false, "https://idp.example/token": true, target.URL: true} {
		req, _ := http.NewRequest("POST", url, nil)
		if err := oauthHTTPClient.CheckRedirect(req, nil); (err == nil) != ok {
			t.Errorf("redirect to %s: %v", url, err)
		}
	}
	if leaked {
		t.Error("checking a redirect must not send a request")
	}
}

// Two definitions may share a name; each must come back to its own row.
func TestVCSImportSameNames(t *testing.T) {
	db := newVCSTestDB(t)
	for _, q := range []string{"select 1", "select 2"} {
		if _, err := addSchedule(db, 1, 30, "same", q, 60, time.Now()); err != nil {
			t.Fatal(err)
		}
		if _, err := saveCustomMonitorUnit(db, 1, nil, "postgresql", "Same", "grid", 30, "", q); err != nil {
			t.Fatal(err)
		}
	}
	files := exportAllFiles(t, db, 1)
	for _, k := range vcsKinds[1:] {
		res, err := k.Import(db, 1, under(k.Root, files))
		if err != nil || res.Created+res.Updated != 0 {
			t.Errorf("%s: re-import = %+v, %v", k.Name, res, err)
		}
	}
	var paused int
	db.QueryRow(`select count(*) from OmniDB_app_schedule where enabled = 0`).Scan(&paused)
	if paused != 0 {
		t.Errorf("an unchanged re-import paused %d schedules", paused)
	}

	// Into an empty database both arrive.
	for _, stmt := range []string{`delete from OmniDB_app_schedule`, `delete from OmniDB_app_monunits`} {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	for _, k := range vcsKinds[1:] {
		if _, err := k.Import(db, 1, under(k.Root, files)); err != nil {
			t.Fatal(err)
		}
	}
	for q, want := range map[string]int{
		`select count(distinct sql) from OmniDB_app_schedule where name = 'same'`:          2,
		`select count(distinct script_data) from OmniDB_app_monunits where title = 'Same'`: 2,
	} {
		var n int
		if err := db.QueryRow(q).Scan(&n); err != nil || n != want {
			t.Errorf("%s = %d (%v), want %d", q, n, err, want)
		}
	}
}

func auditDB(t *testing.T, stmts ...string) *sql.DB {
	t.Helper()
	db, err := openSQLiteTarget(filepath.Join(t.TempDir(), "a.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	for _, s := range stmts {
		if _, err := db.Exec(s); err != nil {
			t.Fatalf("%s: %v", s, err)
		}
	}
	return db
}

func TestMonitorQueryRefusesWrites(t *testing.T) {
	for _, q := range []string{"select 1; delete from t", "with c as (delete from t returning *) select * from c"} {
		if isReadOnlyQuery(q) {
			t.Errorf("%q accepted", q)
		}
	}
}

func TestDumpRoundTrip(t *testing.T) {
	src := auditDB(t,
		`create table t (id integer primary key, "order" text, b blob, twice integer generated always as (id * 2) stored)`,
		`insert into t (id, "order", b) values (1, 'x', x'6162')`)
	var out strings.Builder
	if err := dumpTable(&out, src, "sqlite", "", "t", true); err != nil {
		t.Fatal(err)
	}
	dst := auditDB(t)
	if _, err := restoreScript(dst, out.String()); err != nil {
		t.Fatalf("restore: %v\n%s", err, out.String())
	}
	var order, kind string
	var twice int
	if err := dst.QueryRow(`select "order", typeof(b), twice from t`).Scan(&order, &kind, &twice); err != nil {
		t.Fatal(err)
	}
	if order != "x" || kind != "blob" || twice != 2 {
		t.Fatalf("restored %q %q %d\n%s", order, kind, twice, out.String())
	}
}

func TestMarkBinary(t *testing.T) {
	for _, c := range []struct {
		tech, typ string
		want      string
	}{
		{"mysql", "BLOB", "X'6162'"},
		{"mysql", "TEXT", "'ab'"},
		{"mysql", "DECIMAL", "'ab'"},
		{"mssql", "UNIQUEIDENTIFIER", "0x6162"},
		{"mssql", "DECIMAL", "'ab'"},
		{"postgresql", "BYTEA", `'\x6162'`},
		{"oracle", "RAW", "HEXTORAW('6162')"},
	} {
		vals := []any{[]byte("ab")}
		markBinary(c.tech, []string{c.typ}, vals)
		if got := sqlExportLiteral(vals[0], c.tech); got != c.want {
			t.Errorf("%s %s = %s, want %s", c.tech, c.typ, got, c.want)
		}
	}
}

func TestImplicitForeignKeyColumns(t *testing.T) {
	db := auditDB(t,
		`create table p (b int, a int, primary key (a, b))`,
		`create table c (x int, y int, foreign key (x, y) references p)`)
	fks, err := sqliteForeignKeys(db, "c")
	if err != nil || len(fks) != 2 {
		t.Fatalf("keys = %+v, %v", fks, err)
	}
	cols, err := sqliteForeignKeyColumns(db, "c", fks[0].ConstraintName)
	if err != nil || len(cols) != 2 {
		t.Fatalf("columns = %+v, %v", cols, err)
	}
	for _, c := range cols {
		if want := map[string]string{"x": "a", "y": "b"}[c.ColumnName]; c.RColumnName != want {
			t.Errorf("%s references %q, want %q", c.ColumnName, c.RColumnName, want)
		}
	}
}

func TestCompareUsesTargetColumnNames(t *testing.T) {
	src := auditDB(t, `create table t (id integer primary key, "Full Name" text)`, `insert into t values (1, 'a')`)
	dst := auditDB(t, `create table t (id integer primary key, "Full Name" text)`)
	diff, err := compareTableData(src, "sqlite", "", "t", dst, "sqlite", "", "t", false)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(diff.Script, `"Full Name"`) {
		t.Fatalf("the column's case is lost:\n%s", diff.Script)
	}
}

func TestSpRenameNameParts(t *testing.T) {
	got, err := renameStatement("mssql", "dbo", "a.b", "c]d", "new")
	if err != nil || got != "EXEC sp_rename 'dbo.[a.b].[c]]d]', 'new', 'COLUMN';" {
		t.Fatalf("%s, %v", got, err)
	}
	if got, _ = renameStatement("mssql", "dbo", "t", "", "ž"); got != "EXEC sp_rename 'dbo.t', N'ž';" {
		t.Fatal(got)
	}
}

func TestFullTypes(t *testing.T) {
	for in, want := range map[string]string{
		"int(11)": "int", "bigint(20) unsigned": "bigint unsigned", "tinyint(1)": "tinyint(1)", "varchar(20)": "varchar(20)", "point": "point",
	} {
		if got := normalizeMySQLColumnType(in); got != want {
			t.Errorf("%s = %s, want %s", in, got, want)
		}
	}
	for want, c := range map[string]mssqlColumn{
		"nvarchar(20)": {DataType: "nvarchar", MaxLength: 40}, "varchar(max)": {DataType: "varchar", MaxLength: -1},
		"decimal(10,2)": {DataType: "decimal", Precision: 10, Scale: 2}, "int": {DataType: "int", MaxLength: 4},
	} {
		if got := mssqlFullType(c); got != want {
			t.Errorf("got %s, want %s", got, want)
		}
	}
}

func TestClearClientCancelsStartingQuery(t *testing.T) {
	db := auditDB(t)
	done := make(chan error, 1)
	go func() {
		_, err := startCursor("client1", "tab1", db, "with recursive c(n) as (select 1 union all select n + 1 from c) select max(n) from c", true)
		done <- err
	}()
	key := cursorKey("client1", "tab1")
	for i := 0; i < 500; i++ {
		_, starting := queryCancels.Load(key)
		_, published := queryCursors.Load(key)
		if starting || published {
			break
		}
		time.Sleep(2 * time.Millisecond)
	}
	closeCursorsForClient("client1")
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("the query kept running")
	}
	if _, ok := queryCursors.Load(key); ok {
		t.Fatal("a cursor was left behind")
	}
}

func TestTabDatabaseOverrideReachesGenericRoutes(t *testing.T) {
	src, err := os.ReadFile("generic_handlers.go")
	if err != nil {
		t.Fatal(err)
	}
	body := string(src)
	start := strings.Index(body, "func resolveNativeRequest(")
	end := start + strings.Index(body[start:], "\n}\n")
	if !strings.Contains(body[start:end], "applyActiveDatabaseOverride(r, tabID, info)") {
		t.Fatal("resolveNativeRequest ignores the tab's active database")
	}
}

// Needs a throwaway server: OMNIDB_AUDIT_PG=postgres://... go test -run TestPostgresAudit
func TestPostgresAudit(t *testing.T) {
	dsn := os.Getenv("OMNIDB_AUDIT_PG")
	if dsn == "" {
		t.Skip("OMNIDB_AUDIT_PG not set")
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, s := range []string{
		`drop schema if exists s1 cascade`, `drop schema if exists s2 cascade`, `create schema s1`, `create schema s2`,
		`create type s1.mood as enum ('a', 'b')`, `create type s2.mood as enum ('a', 'b')`,
		`create table s1.t (id int generated always as identity primary key, name varchar(50), tags text[], m s1.mood, ms s1.mood[], n numeric(10,2))`,
		`create table s2.t (id int generated always as identity primary key, name varchar(20), tags int[], m s2.mood, ms s2.mood[], n numeric(10,2))`,
		`create table s1."My T" (id int generated always as identity primary key, "Order" int, "order" int, b bytea, g int generated always as ("Order" * 2) stored)`,
		`insert into s1."My T" ("Order", "order", b) values (3, 4, 'ab')`,
	} {
		if _, err := db.Exec(s); err != nil {
			t.Fatalf("%s: %v", s, err)
		}
	}
	src, err := readSchemaModel(db, "postgresql", "s1")
	if err != nil {
		t.Fatal(err)
	}
	dst, err := readSchemaModel(db, "postgresql", "s2")
	if err != nil {
		t.Fatal(err)
	}
	d := diffSchemas(src, dst)
	if len(d.TypeChanges) != 2 || d.TypeChanges[0].Source != "character varying(50)" || d.TypeChanges[1].Source != "text[]" {
		t.Errorf("type changes = %+v", d.TypeChanges)
	}

	plan, err := buildRenamePlan(db, "postgresql", "s1", `"My T"`, "order", "position")
	if err != nil || !strings.Contains(plan.SQL, `RENAME COLUMN "order" TO "position"`) {
		t.Errorf("rename = %+v, %v", plan, err)
	}

	var out strings.Builder
	if err := dumpTable(&out, db, "postgresql", "s1", `"My T"`, true); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`drop table s1."My T"`); err != nil {
		t.Fatal(err)
	}
	if _, err := restoreScript(db, out.String()); err != nil {
		t.Fatalf("restore: %v\n%s", err, out.String())
	}
	var b []byte
	var g int
	if err := db.QueryRow(`select b, g from s1."My T" where id = 1`).Scan(&b, &g); err != nil || string(b) != "ab" || g != 6 {
		t.Fatalf("restored %q %d %v\n%s", b, g, err, out.String())
	}
}

func TestEditDataInsertLeavesEmptyCellsToTheDatabase(t *testing.T) {
	db := auditDB(t, `create table t (id integer primary key, a text default 'dflt', b text default 'x')`)
	null, text := "[null]", "v"
	cols := []editDataColumnRef{{VColumn: "id"}, {VColumn: "a"}, {VColumn: "b"}}
	rows := [][]*string{{nil, nil, nil, &null}, {nil, nil, &text, nil}}
	res, err := saveEditDataRows(db, "sqlite", "", "t", rows, []editDataRowInfo{{Mode: 2}, {Mode: 2, Index: 1}}, cols)
	if err != nil || res[0].Error || res[1].Error {
		t.Fatalf("%+v, %v", res, err)
	}
	var got string
	if err := db.QueryRow(`select group_concat(id || a || coalesce(b, 'NULL'), ',') from t`).Scan(&got); err != nil || got != "1dfltNULL,2vx" {
		t.Fatalf("rows = %q, %v", got, err)
	}
	pk := []editDataPKValue{{VColumn: "id", VUnknown: true}}
	res, err = saveEditDataRows(db, "sqlite", "", "t", [][]*string{nil}, []editDataRowInfo{{Mode: -1, PK: pk}}, cols)
	if err != nil || !res[0].Error {
		t.Fatalf("a row with an unknown key must be refused: %+v, %v", res, err)
	}
}

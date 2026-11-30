package main

import (
	"net"
	"os"
	"strings"
	"testing"
)

// Version-gated PostgreSQL behaviour against a real server. Needs a throwaway
// PostgreSQL (OMNIDB_TEST_PG_ADDR=host:port, trust auth, user "postgres");
// skipped otherwise. Run it against several majors with
// scripts/test-postgres-versions.sh.
func TestPostgreSQLVersionGatedBehaviour(t *testing.T) {
	addr := os.Getenv("OMNIDB_TEST_PG_ADDR")
	if addr == "" {
		t.Skip("OMNIDB_TEST_PG_ADDR not set")
	}
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		t.Fatal(err)
	}
	db, err := openPostgreSQLTarget(&ConnectionInfo{Technology: "postgresql", Server: host, Port: port, Database: "postgres", Username: "postgres"})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	verNum, err := pgServerVersionNum(db)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("server_version_num = %d", verNum)

	t.Run("tree info", func(t *testing.T) {
		info, err := postgresqlTreeInfo(db)
		if err != nil {
			t.Fatal(err)
		}
		if info["version_num"] != verNum {
			t.Errorf("version_num = %v, want %d", info["version_num"], verNum)
		}
		repack, _ := info["repack_table"].(string)
		if (verNum >= 190000) != (repack != "") {
			t.Errorf("repack_table template %q does not match server version %d", repack, verNum)
		}
	})

	t.Run("table DDL", func(t *testing.T) {
		db.Exec(`drop schema if exists zz_ver cascade`)
		defer db.Exec(`drop schema if exists zz_ver cascade`)
		stmts := []string{
			`create schema zz_ver`,
			`create table zz_ver.t (id int primary key, name text not null, stored_len int generated always as (length(name)) stored)`,
		}
		if verNum >= 180000 {
			stmts = append(stmts, `alter table zz_ver.t add column virt_len int generated always as (length(name) * 2) virtual`)
		}
		for _, s := range stmts {
			if _, err := db.Exec(s); err != nil {
				t.Fatalf("%s: %v", s, err)
			}
		}
		ddl, err := postgresqlDDLClass(db, "zz_ver", "t")
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(ddl, "NOT NULL") {
			t.Errorf("DDL lost the NOT NULL column:\n%s", ddl)
		}
		// PostgreSQL 18 catalogues NOT NULL as a constraint; it must not be
		// emitted a second time as ALTER TABLE ... ADD CONSTRAINT.
		for _, line := range strings.Split(ddl, "\n") {
			if strings.Contains(line, "ADD CONSTRAINT") && strings.Contains(strings.ToUpper(line), "NOT NULL") {
				t.Errorf("duplicate NOT NULL constraint in DDL: %s", line)
			}
		}
		if !strings.Contains(ddl, "STORED") {
			t.Errorf("stored generated column missing STORED:\n%s", ddl)
		}
		if verNum >= 180000 {
			if !strings.Contains(ddl, "virt_len") || !strings.Contains(ddl, "(length(name) * 2)") {
				t.Errorf("virtual generated column lost its expression:\n%s", ddl)
			}
		}
		// The point of a DDL tab is that it can be run: the generated script
		// must recreate the table (a bare "AS length(name)" is a syntax error).
		if _, err := db.Exec(`drop table zz_ver.t`); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(ddl); err != nil {
			t.Errorf("generated DDL does not run: %v\n%s", err, ddl)
		}
	})

	t.Run("PostgreSQL 19 monitoring units", func(t *testing.T) {
		for id := 16; id <= 19; id++ {
			u, ok := lookupBuiltinUnit("postgresql", id)
			if !ok {
				t.Fatalf("unit %d not registered", id)
			}
			res, err := u.Data(db, nil)
			if verNum >= 190000 {
				if err != nil {
					t.Errorf("%s: %v", u.Title, err)
				} else if res["datasets"] == nil {
					t.Errorf("%s returned no dataset", u.Title)
				}
			} else if err == nil || !strings.Contains(err.Error(), "PostgreSQL 19") {
				t.Errorf("%s on %d: want a 'requires PostgreSQL 19' error, got %v", u.Title, verNum, err)
			}
		}
	})
}

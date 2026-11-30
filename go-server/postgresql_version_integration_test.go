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

	t.Run("publication and subscription DDL round-trip", func(t *testing.T) {
		cleanup := func() {
			db.Exec(`drop subscription if exists zz_sub`)
			db.Exec(`drop publication if exists zz_pub`)
			db.Exec(`drop publication if exists zz_pub_seq`)
			db.Exec(`drop schema if exists zz_rep cascade`)
		}
		cleanup()
		defer cleanup()
		stmts := []string{`create schema zz_rep`, `create table zz_rep.a (id int primary key)`, `create table zz_rep.b (id int primary key)`}
		if verNum >= 130000 {
			stmts = append(stmts, `create publication zz_pub for table zz_rep.a with (publish_via_partition_root = true)`)
		} else {
			stmts = append(stmts, `create publication zz_pub for table zz_rep.a`)
		}
		if verNum >= 190000 {
			stmts = append(stmts, `create publication zz_pub_seq for all tables except (table zz_rep.b), all sequences`)
		}
		for _, q := range stmts {
			if _, err := db.Exec(q); err != nil {
				t.Fatalf("%s: %v", q, err)
			}
		}

		roundTrip := func(pub string, want ...string) {
			ddl, err := postgresqlDDLPublication(db, pub)
			if err != nil {
				t.Fatal(err)
			}
			for _, w := range want {
				if !strings.Contains(ddl, w) {
					t.Errorf("%s DDL missing %q:\n%s", pub, w, ddl)
				}
			}
			if _, err := db.Exec(`drop publication ` + pub); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Exec(ddl); err != nil {
				t.Errorf("%s DDL does not run: %v\n%s", pub, err, ddl)
			}
		}
		if verNum >= 130000 {
			roundTrip("zz_pub", "FOR TABLE zz_rep.a", "publish_via_partition_root = true")
		} else {
			roundTrip("zz_pub", "FOR TABLE zz_rep.a")
		}
		if verNum >= 190000 {
			roundTrip("zz_pub_seq", "FOR ALL TABLES EXCEPT (TABLE zz_rep.b), ALL SEQUENCES")
			props, err := postgresqlPropertiesPublication(db, "zz_pub_seq")
			if err != nil {
				t.Fatal(err)
			}
			got := map[string]string{}
			for _, kv := range props {
				got[kv[0]] = kv[1]
			}
			if got["Excluded Tables"] != "zz_rep.b" || got["All Sequences"] == "" {
				t.Errorf("publication properties lack the PG19 fields: %v", props)
			}
		}

		if verNum >= 190000 {
			if _, err := db.Exec(`create subscription zz_sub connection 'dbname=postgres' publication zz_pub with (connect = false, slot_name = NONE, enabled = false, retain_dead_tuples = true, max_retention_duration = 5000)`); err != nil {
				t.Fatalf("create subscription: %v", err)
			}
			ddl, err := postgresqlDDLSubscription(db, "zz_sub")
			if err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(ddl, "retain_dead_tuples = true") || !strings.Contains(ddl, "max_retention_duration = 5000") {
				t.Errorf("subscription DDL lost the PG19 settings:\n%s", ddl)
			}
			if _, err := db.Exec(`drop subscription zz_sub`); err != nil {
				t.Fatal(err)
			}
			if _, err := db.Exec(ddl); err != nil {
				t.Errorf("subscription DDL does not run: %v\n%s", err, ddl)
			}
			props, err := postgresqlPropertiesSubscription(db, "zz_sub")
			if err != nil {
				t.Fatal(err)
			}
			found := false
			for _, kv := range props {
				if kv[0] == "Max Retention Duration (ms)" && kv[1] == "5000" {
					found = true
				}
			}
			if !found {
				t.Errorf("subscription properties lack the retention settings: %v", props)
			}
		}
	})
}

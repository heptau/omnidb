package main

import (
	"strings"
	"testing"
)

func TestPostgresqlTemplatesPG19(t *testing.T) {
	old := postgresqlTreeInfoTemplates(180000)
	cur := postgresqlTreeInfoTemplates(190000)

	if old["repack_table"] != "" {
		t.Errorf("repack_table must be empty below PostgreSQL 19, got %q", old["repack_table"])
	}
	if !strings.HasPrefix(cur["repack_table"], "REPACK") || !strings.Contains(cur["repack_table"], "#table_name#") {
		t.Errorf("unexpected repack_table template: %q", cur["repack_table"])
	}

	for _, c := range []struct{ key, want string }{
		{"create_publication", "ALL SEQUENCES"},
		{"alter_publication", "ALL SEQUENCES"},
		{"create_subscription", "retain_dead_tuples"},
		{"alter_subscription", "REFRESH SEQUENCES"},
		{"alter_table", "[ ENFORCED | NOT ENFORCED ]"},
	} {
		if !strings.Contains(cur[c.key], c.want) {
			t.Errorf("%s (PG19) should mention %q", c.key, c.want)
		}
		if strings.Contains(old[c.key], c.want) {
			t.Errorf("%s (PG18) must not mention %q", c.key, c.want)
		}
	}
}

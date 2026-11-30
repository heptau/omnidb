package main

import "testing"

func TestPG19MonitoringUnitsRegistered(t *testing.T) {
	seen := map[int]bool{}
	for _, u := range builtinUnitsForDBMS("postgresql") {
		if seen[u.ID] {
			t.Fatalf("duplicate postgresql unit id %d", u.ID)
		}
		seen[u.ID] = true
		if u.ID >= 16 && u.Default {
			t.Errorf("unit %d (%s) needs PostgreSQL 19 and must not be a default unit", u.ID, u.Title)
		}
		if u.Chart == nil || u.Data == nil {
			t.Errorf("unit %d has no chart/data function", u.ID)
		}
	}
	for id := 16; id <= 19; id++ {
		if !seen[id] {
			t.Errorf("PostgreSQL 19 unit %d is not registered", id)
		}
	}
}

package main

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
)

// The object tree's search field on PostgreSQL. Loading the whole tree to search it
// is hopeless on a big catalog (every table alone is ten lazy branches), so this
// answers in one catalog query which schemas and which tables/views hold something
// whose name contains the text (and what kind of thing: column, index, ...); the page
// then loads only those branches.

type searchObjectsRequest struct {
	baseRequest
	PQuery string `json:"p_query"`
}

// An index, constraint or trigger is left out when its table's name matches too: such
// names are usually derived from the table's (orders_pkey), so the table already is the
// hit and opening every one of them would be pure cost.
//
// searchObjectsSQL returns (schema, parent, kind) for every match: parent is the table,
// view or materialized view a column, index, constraint, trigger or partition belongs
// to (kind says which), both empty for objects that sit directly in the schema. position() keeps the
// substring test free of LIKE escaping.
const searchObjectsSQL = `
with q as (select lower($1::text) as q)
select schema, parent, kind from (
	select n.nspname as schema, '' as parent, '' as kind
	from pg_namespace n, q
	where position(q.q in lower(n.nspname)) > 0
	union all
	select n.nspname, '', ''
	from pg_class c
	join pg_namespace n on n.oid = c.relnamespace, q
	where c.relkind in ('r', 'p', 'v', 'm', 'f', 'S') and not c.relispartition
	  and position(q.q in lower(c.relname)) > 0
	union all
	select n.nspname, pc.relname, 'partition'
	from pg_class c
	join pg_inherits i on i.inhrelid = c.oid
	join pg_class pc on pc.oid = i.inhparent
	join pg_namespace n on n.oid = pc.relnamespace, q
	where c.relispartition and position(q.q in lower(c.relname)) > 0
	union all
	select n.nspname, c.relname, 'column'
	from pg_attribute a
	join pg_class c on c.oid = a.attrelid
	join pg_namespace n on n.oid = c.relnamespace, q
	where a.attnum > 0 and not a.attisdropped and c.relkind in ('r', 'p', 'v', 'm', 'f')
	  and position(q.q in lower(a.attname)) > 0
	union all
	select n.nspname, t.relname, 'index'
	from pg_index x
	join pg_class ic on ic.oid = x.indexrelid
	join pg_class t on t.oid = x.indrelid
	join pg_namespace n on n.oid = t.relnamespace, q
	where position(q.q in lower(ic.relname)) > 0
	  and position(q.q in lower(t.relname)) = 0
	union all
	select n.nspname, t.relname, 'constraint'
	from pg_constraint k
	join pg_class t on t.oid = k.conrelid
	join pg_namespace n on n.oid = t.relnamespace, q
	where position(q.q in lower(k.conname)) > 0
	  and position(q.q in lower(t.relname)) = 0
	union all
	select n.nspname, t.relname, 'trigger'
	from pg_trigger g
	join pg_class t on t.oid = g.tgrelid
	join pg_namespace n on n.oid = t.relnamespace, q
	where not g.tgisinternal and position(q.q in lower(g.tgname)) > 0
	  and position(q.q in lower(t.relname)) = 0
	union all
	select n.nspname, '', ''
	from pg_proc p
	join pg_namespace n on n.oid = p.pronamespace, q
	where position(q.q in lower(p.proname)) > 0
	union all
	select n.nspname, '', ''
	from pg_type ty
	join pg_namespace n on n.oid = ty.typnamespace, q
	where ty.typtype in ('d', 'e', 'r', 'm') and position(q.q in lower(ty.typname)) > 0
) hits
group by schema, parent, kind
limit 5000`

func handleSearchObjectsPostgreSQL(upstream *url.URL, fallback http.Handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		raw, err := readFormData(r)
		if err != nil || raw == "" {
			writeBadRequest(w)
			return
		}
		var req searchObjectsRequest
		if err := json.Unmarshal([]byte(raw), &req); err != nil {
			writeBadRequest(w)
			return
		}
		db, info, ok := resolveNativeRequest(w, r, upstream, fallback, req.databaseIndex(), req.tabID())
		if !ok {
			return
		}
		defer db.Close()

		out := []map[string]string{}
		if info.Technology != "postgresql" || strings.TrimSpace(req.PQuery) == "" {
			writeEnvelope(w, out, false, -1)
			return
		}
		rows, err := db.Query(searchObjectsSQL, strings.TrimSpace(req.PQuery))
		if err != nil {
			writeDatabaseError(w, err.Error())
			return
		}
		defer rows.Close()
		for rows.Next() {
			var schema, parent, kind string
			if err := rows.Scan(&schema, &parent, &kind); err != nil {
				writeDatabaseError(w, err.Error())
				return
			}
			out = append(out, map[string]string{"schema": schema, "parent": parent, "kind": kind})
		}
		if err := rows.Err(); err != nil {
			writeDatabaseError(w, err.Error())
			return
		}
		writeEnvelope(w, out, false, -1)
	}
}

package main

import (
	"database/sql"
	"strings"
)

// dumpColumnInfo says which columns of a table a dump must leave out of its
// INSERT statements (no engine accepts a value for a generated column) and
// whether PostgreSQL needs OVERRIDING SYSTEM VALUE for an identity column.
type dumpColumnInfo struct {
	Generated      map[string]bool
	AlwaysIdentity bool
}

// readDumpColumnInfo takes the verified plain schema and table names.
func readDumpColumnInfo(db *sql.DB, technology, schema, table string) (dumpColumnInfo, error) {
	info := dumpColumnInfo{Generated: map[string]bool{}}
	var query string
	args := []any{schema, table}
	switch {
	case technology == "sqlite":
		query, args = `select name, 'generated' from pragma_table_xinfo(?) where hidden in (2, 3)`, []any{table}
	case technology == "postgresql":
		// The two columns exist (always "NEVER"/NULL) before the features do.
		query = `
			select column_name, case when is_generated = 'ALWAYS' then 'generated' else 'identity' end
			from information_schema.columns
			where table_schema = $1 and table_name = $2 and (is_generated = 'ALWAYS' or identity_generation = 'ALWAYS')`
	case isMySQLFamily(technology):
		// EXTRA also reads DEFAULT_GENERATED, for a mere default expression.
		query = `
			select column_name, 'generated' from information_schema.columns
			where table_schema = ? and table_name = ?
			  and (extra like '%VIRTUAL%' or extra like '%STORED%' or extra like '%PERSISTENT%')`
	case isMSSQL(technology):
		// A rowversion (189) cannot be written either.
		query = `
			select c.name, 'generated' from sys.columns c
			where c.object_id = object_id(quotename(@p1) + '.' + quotename(@p2))
			  and (c.is_computed = 1 or c.system_type_id = 189)`
	case isOracle(technology):
		query = `select column_name, 'generated' from all_tab_cols where owner = :1 and table_name = :2 and virtual_column = 'YES' and hidden_column = 'NO'`
		args = []any{unwrapOracleDisplayIdent(schema), unwrapOracleDisplayIdent(table)}
	case isFirebird(technology):
		query = `
			select trim(rf.rdb$field_name), 'generated' from rdb$relation_fields rf
			join rdb$fields f on f.rdb$field_name = rf.rdb$field_source
			where trim(rf.rdb$relation_name) = ? and f.rdb$computed_blr is not null`
		args = []any{table}
	default:
		return info, nil
	}
	rows, err := db.Query(query, args...)
	if err != nil {
		return info, err
	}
	defer rows.Close()
	for rows.Next() {
		var name, kind string
		if err := rows.Scan(&name, &kind); err != nil {
			return info, err
		}
		if strings.TrimSpace(kind) == "identity" {
			info.AlwaysIdentity = true
		} else {
			info.Generated[name] = true
		}
	}
	return info, rows.Err()
}

// quoteRawIdent quotes a plain (never catalog-quoted) identifier.
func quoteRawIdent(technology, name string) string {
	switch {
	case isMySQLFamily(technology):
		return quoteMySQLIdent(name)
	case isMSSQL(technology):
		return quoteMSSQLIdent(name)
	}
	return quotePostgresIdentifierDoubleQuoted(name)
}

// dumpSelectList returns the select list of a dump: "*", or the columns that
// can be written back when some cannot.
func dumpSelectList(db *sql.DB, technology, tableRef string, info dumpColumnInfo) (string, error) {
	if len(info.Generated) == 0 {
		return "*", nil
	}
	rows, err := db.Query("select * from " + tableRef + " where 1 = 0")
	if err != nil {
		return "", err
	}
	defer rows.Close()
	names, err := rows.Columns()
	if err != nil {
		return "", err
	}
	var list []string
	for _, n := range names {
		if !info.Generated[n] {
			list = append(list, quoteRawIdent(technology, n))
		}
	}
	if len(list) == 0 {
		return "*", nil
	}
	return strings.Join(list, ", "), nil
}

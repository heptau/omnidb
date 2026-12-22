package main

import (
	"context"
	"database/sql"
	"fmt"
	"regexp"
	"strings"
)

// Column types with their length/precision, as DDL spells them. The tree's
// column introspection (editDataColumns) reports bare names -- "ARRAY" and
// "USER-DEFINED" on PostgreSQL, "varchar" without its length on MySQL -- which
// neither tells two columns apart nor can be written into a statement.

// mysqlIntWidth matches an integer's display width, which MariaDB still
// reports and MySQL 8 does not. tinyint(1) is kept: it is how BOOLEAN reads.
var mysqlIntWidth = regexp.MustCompile(`(?i)\b(smallint|mediumint|int|bigint|tinyint)\((\d+)\)`)

func normalizeMySQLColumnType(t string) string {
	return mysqlIntWidth.ReplaceAllStringFunc(t, func(m string) string {
		if strings.EqualFold(m, "tinyint(1)") {
			return m
		}
		return m[:strings.IndexByte(m, '(')]
	})
}

// mssqlFullType adds a column's length, precision or scale to its type name.
func mssqlFullType(c mssqlColumn) string {
	length := func(n int64) string {
		if n < 0 {
			return c.DataType + "(max)"
		}
		return fmt.Sprintf("%s(%d)", c.DataType, n)
	}
	switch strings.ToLower(c.DataType) {
	case "char", "varchar", "binary", "varbinary":
		return length(int64(c.MaxLength))
	case "nchar", "nvarchar":
		if c.MaxLength < 0 {
			return length(-1)
		}
		return length(int64(c.MaxLength) / 2) // stored in bytes, declared in characters
	case "decimal", "numeric":
		return fmt.Sprintf("%s(%d,%d)", c.DataType, c.Precision, c.Scale)
	case "datetime2", "datetimeoffset", "time":
		return fmt.Sprintf("%s(%d)", c.DataType, c.Scale)
	}
	return c.DataType
}

// pgFullType is a PostgreSQL column's type as format_type spells it, always
// schema-qualified outside pg_catalog. Own marks a type living in the table's
// own schema (and not there merely because an extension was installed in it).
type pgFullType struct {
	Type string
	Own  bool
}

// postgresqlFullTypes reads the column types of every table of a schema, keyed
// by table and column name, all in their quote_ident() form.
func postgresqlFullTypes(db *sql.DB, schema string) (map[string]map[string]pgFullType, error) {
	ctx := context.Background()
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	// format_type omits the schema of a type the search path finds, so the same
	// type would read differently depending on which schema is compared.
	if _, err := tx.ExecContext(ctx, `set local search_path to ''`); err != nil {
		return nil, err
	}
	rows, err := tx.QueryContext(ctx, `
		SELECT quote_ident(c.relname), quote_ident(a.attname), format_type(a.atttypid, a.atttypmod),
			et.typnamespace = c.relnamespace AND NOT EXISTS (
				SELECT 1 FROM pg_depend d
				WHERE d.classid = 'pg_type'::regclass AND d.objid = et.oid AND d.deptype = 'e'
			)
		FROM pg_attribute a
		JOIN pg_class c ON c.oid = a.attrelid
		JOIN pg_namespace n ON n.oid = c.relnamespace
		JOIN pg_type t ON t.oid = a.atttypid
		JOIN pg_type et ON et.oid = CASE WHEN t.typelem <> 0 AND t.typlen = -1 THEN t.typelem ELSE t.oid END
		WHERE a.attnum > 0 AND NOT a.attisdropped AND c.relkind IN ('r', 'f', 'p')
			AND quote_ident(n.nspname) = $1
	`, schema)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]map[string]pgFullType{}
	for rows.Next() {
		var table, column string
		var ft pgFullType
		if err := rows.Scan(&table, &column, &ft.Type, &ft.Own); err != nil {
			return nil, err
		}
		if out[table] == nil {
			out[table] = map[string]pgFullType{}
		}
		out[table][column] = ft
	}
	return out, rows.Err()
}

// compareColumns is editDataColumns with full types where they are known.
func compareColumns(technology string, db *sql.DB, schema, table string) ([]editDataColumn, error) {
	if isMSSQL(technology) {
		cols, err := mssqlColumns(db, schema, table)
		if err != nil {
			return nil, err
		}
		out := make([]editDataColumn, len(cols))
		for i, c := range cols {
			out[i] = editDataColumn{c.Name, mssqlFullType(c)}
		}
		return out, nil
	}
	cols, err := editDataColumns(technology, db, schema, table)
	if err != nil || !isMySQLFamily(technology) {
		return cols, err
	}
	rows, err := db.Query(`select column_name, column_type from information_schema.columns where table_schema = ? and table_name = ?`, schema, table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	full := map[string]string{}
	for rows.Next() {
		var name, colType string
		if err := rows.Scan(&name, &colType); err != nil {
			return nil, err
		}
		full[name] = normalizeMySQLColumnType(colType)
	}
	for i, c := range cols {
		if t := full[c.Name]; t != "" {
			cols[i].DataType = t
		}
	}
	return cols, rows.Err()
}

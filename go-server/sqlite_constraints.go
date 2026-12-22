package main

import (
	"database/sql"
	"fmt"
	"strings"
)

// quoteIdent does the same naive single-quote escaping SQLite.py itself
// relies on before interpolating a table/index/view name into a PRAGMA
// statement (PRAGMAs don't accept bound parameters).
func quoteIdent(name string) string {
	return strings.ReplaceAll(name, "'", "''")
}

// sqliteVerifiedTableName confirms table is a real table name via a
// parameterized sqlite_master lookup and returns the name sqlite_master
// itself reports — not just a bool — so every caller interpolates that
// freshly-read, trusted value into its PRAGMA statement instead of the
// original (request-controlled) parameter. A bool guard followed by
// re-using the original parameter still leaves that parameter, unchanged,
// flowing straight into the PRAGMA string build; static analysis (CodeQL's
// go/sql-injection, in particular) has no way to know a same-named check
// happened earlier in the function and keeps flagging it, even though the
// PRAGMA can only ever run against a real object at that point. Returning
// the row's own value instead — the same technique used for the docs.html
// lang-switcher fix (returning supported[idx], not the raw candidate) —
// makes that safety property visible to the analysis, not just true at
// runtime. PK/FK/unique/index concepts only apply to tables, not views.
func sqliteVerifiedTableName(db *sql.DB, table string) (string, error) {
	return sqliteSchemaObjectName(db, `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`, table)
}

// sqliteVerifiedTableOrViewName is sqliteVerifiedTableName's counterpart for
// PRAGMA table_info, which works identically on tables and views.
func sqliteVerifiedTableOrViewName(db *sql.DB, table string) (string, error) {
	return sqliteSchemaObjectName(db, `SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?`, table)
}

// sqliteSchemaObjectName returns "" (no error) if name doesn't match any row.
func sqliteSchemaObjectName(db *sql.DB, query, name string) (string, error) {
	var verified string
	err := db.QueryRow(query, name).Scan(&verified)
	if err == sql.ErrNoRows {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	return verified, nil
}

// sqlitePrimaryKeyColumnNames returns the column names PRAGMA table_info
// marks as part of the primary key, in the order SQLite reports them.
func sqlitePrimaryKeyColumnNames(db *sql.DB, table string) ([]string, error) {
	verified, err := sqliteVerifiedTableName(db, table)
	if err != nil || verified == "" {
		return nil, err
	}
	rows, err := db.Query(fmt.Sprintf("PRAGMA table_info('%s')", quoteIdent(verified)))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var names []string
	for rows.Next() {
		var cid, notNull, pk int
		var name, colType string
		var dfltValue sql.NullString
		if err := rows.Scan(&cid, &name, &colType, &notNull, &dfltValue, &pk); err != nil {
			return nil, err
		}
		if pk != 0 {
			names = append(names, name)
		}
	}
	return names, rows.Err()
}

// sqlitePrimaryKeys mirrors SQLite.py's QueryTablesPrimaryKeys: one
// "pk_<table>" constraint-name entry per PK column (SQLite has no real
// named PK constraints, OmniDB synthesizes one).
func sqlitePrimaryKeys(db *sql.DB, table string) ([]string, error) {
	cols, err := sqlitePrimaryKeyColumnNames(db, table)
	if err != nil {
		return nil, err
	}
	// One row per PK CONSTRAINT (there's only ever one per table in
	// SQLite), not one per PK column — a composite primary key used to
	// emit len(cols) identical "pk_<table>" rows, showing N duplicate
	// "Primary Key" tree nodes for a 2+ column PK instead of one. Compare
	// mysqlPrimaryKeys' `select distinct`, which collapses the same
	// one-row-per-column-in-catalog shape for the same reason.
	names := make([]string, 0, 1)
	if len(cols) > 0 {
		names = append(names, "pk_"+table)
	}
	return names, nil
}

type sqliteForeignKey struct {
	ConstraintName string
	RTableName     string
	DeleteRule     string
	UpdateRule     string
}

// sqliteForeignKeys mirrors SQLite.py's QueryTablesForeignKeys for a single
// table (tree_sqlite.py always calls it scoped to one table).
func sqliteForeignKeys(db *sql.DB, table string) ([]sqliteForeignKey, error) {
	verified, err := sqliteVerifiedTableName(db, table)
	if err != nil || verified == "" {
		return nil, err
	}
	rows, err := db.Query(fmt.Sprintf("PRAGMA foreign_key_list('%s')", quoteIdent(verified)))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var fks []sqliteForeignKey
	for rows.Next() {
		var id, seq int
		var rTable, from, onUpdate, onDelete, match string
		var to sql.NullString // NULL for a plain REFERENCES parent, without a column
		if err := rows.Scan(&id, &seq, &rTable, &from, &to, &onUpdate, &onDelete, &match); err != nil {
			return nil, err
		}
		fks = append(fks, sqliteForeignKey{
			ConstraintName: fmt.Sprintf("%s_fk_%d", verified, id),
			RTableName:     rTable,
			DeleteRule:     onDelete,
			UpdateRule:     onUpdate,
		})
	}
	return fks, rows.Err()
}

type sqliteForeignKeyColumn struct {
	RTableName  string
	DeleteRule  string
	UpdateRule  string
	ColumnName  string
	RColumnName string
}

// sqliteForeignKeyColumns mirrors SQLite.py's QueryTablesForeignKeysColumns.
func sqliteForeignKeyColumns(db *sql.DB, table, fkey string) ([]sqliteForeignKeyColumn, error) {
	verified, err := sqliteVerifiedTableName(db, table)
	if err != nil || verified == "" {
		return nil, err
	}
	rows, err := db.Query(fmt.Sprintf("PRAGMA foreign_key_list('%s')", quoteIdent(verified)))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var cols []sqliteForeignKeyColumn
	var seqs []int // position of each column within the key
	implicit := false
	for rows.Next() {
		var id, seq int
		var rTable, from, onUpdate, onDelete, match string
		var to sql.NullString // NULL for a plain REFERENCES parent, without a column
		if err := rows.Scan(&id, &seq, &rTable, &from, &to, &onUpdate, &onDelete, &match); err != nil {
			return nil, err
		}
		if fmt.Sprintf("%s_fk_%d", verified, id) == fkey {
			cols = append(cols, sqliteForeignKeyColumn{
				RTableName:  rTable,
				DeleteRule:  onDelete,
				UpdateRule:  onUpdate,
				ColumnName:  from,
				RColumnName: to.String,
			})
			implicit = implicit || !to.Valid
			seqs = append(seqs, seq)
		}
	}
	if err := rows.Err(); err != nil || !implicit {
		return cols, err
	}
	rows.Close()

	// The parent's primary key is meant, column by column in its own order.
	pkRows, err := db.Query(`select name from pragma_table_info(?) where pk > 0 order by pk`, cols[0].RTableName)
	if err != nil {
		return nil, err
	}
	defer pkRows.Close()
	var pk []string
	for pkRows.Next() {
		var name string
		if err := pkRows.Scan(&name); err != nil {
			return nil, err
		}
		pk = append(pk, name)
	}
	for i, seq := range seqs {
		if seq < len(pk) {
			cols[i].RColumnName = pk[seq]
		}
	}
	return cols, pkRows.Err()
}

// sqliteUniques mirrors SQLite.py's QueryTablesUniques for a single table —
// PRAGMA index_list's origin='u' marks an index created by a UNIQUE
// constraint (as opposed to 'c' for a plain CREATE INDEX, or 'pk').
func sqliteUniques(db *sql.DB, table string) ([]string, error) {
	verified, err := sqliteVerifiedTableName(db, table)
	if err != nil || verified == "" {
		return nil, err
	}
	rows, err := db.Query(fmt.Sprintf("PRAGMA index_list('%s')", quoteIdent(verified)))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var names []string
	for rows.Next() {
		var seq int
		var name, origin string
		var unique, partial int
		if err := rows.Scan(&seq, &name, &unique, &origin, &partial); err != nil {
			return nil, err
		}
		if origin == "u" {
			names = append(names, name)
		}
	}
	return names, rows.Err()
}

// sqliteUniqueColumns mirrors SQLite.py's QueryTablesUniquesColumns.
func sqliteUniqueColumns(db *sql.DB, table, unique string) ([]string, error) {
	return sqliteIndexInfoColumns(db, table, unique, "u")
}

type sqliteIndex struct {
	Name       string
	Uniqueness string
}

// sqliteIndexes mirrors SQLite.py's QueryTablesIndexes for a single table —
// origin='c' marks a plain CREATE INDEX (as opposed to 'u'/'pk', which are
// synthesized by constraints and shown under Uniques/Primary Key instead).
func sqliteIndexes(db *sql.DB, table string) ([]sqliteIndex, error) {
	verified, err := sqliteVerifiedTableName(db, table)
	if err != nil || verified == "" {
		return nil, err
	}
	rows, err := db.Query(fmt.Sprintf("PRAGMA index_list('%s')", quoteIdent(verified)))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var indexes []sqliteIndex
	for rows.Next() {
		var seq int
		var name, origin string
		var unique, partial int
		if err := rows.Scan(&seq, &name, &unique, &origin, &partial); err != nil {
			return nil, err
		}
		if origin == "c" {
			uniqueness := "Non Unique"
			if unique == 1 {
				uniqueness = "Unique"
			}
			indexes = append(indexes, sqliteIndex{Name: name, Uniqueness: uniqueness})
		}
	}
	return indexes, rows.Err()
}

// sqliteIndexColumns mirrors SQLite.py's QueryTablesIndexesColumns.
func sqliteIndexColumns(db *sql.DB, table, index string) ([]string, error) {
	return sqliteIndexInfoColumns(db, table, index, "c")
}

// sqliteIndexInfoColumns backs both sqliteUniqueColumns and
// sqliteIndexColumns — same PRAGMA index_list -> PRAGMA index_info chain,
// filtered by a different origin ('u' for uniques, 'c' for plain indexes).
func sqliteIndexInfoColumns(db *sql.DB, table, indexName, origin string) ([]string, error) {
	verified, err := sqliteVerifiedTableName(db, table)
	if err != nil || verified == "" {
		return nil, err
	}
	rows, err := db.Query(fmt.Sprintf("PRAGMA index_list('%s')", quoteIdent(verified)))
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	// verifiedIndex is set to the PRAGMA's own row value, not indexName
	// itself, for the same reason sqliteVerifiedTableName returns a value
	// rather than a bool — index_info's PRAGMA sink must consume a name
	// this function already read from SQLite, not the original parameter.
	var verifiedIndex string
	for rows.Next() {
		var seq int
		var name, rowOrigin string
		var unique, partial int
		if err := rows.Scan(&seq, &name, &unique, &rowOrigin, &partial); err != nil {
			return nil, err
		}
		if rowOrigin == origin && name == indexName {
			verifiedIndex = name
			break
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if verifiedIndex == "" {
		return nil, nil
	}

	colRows, err := db.Query(fmt.Sprintf("PRAGMA index_info('%s')", quoteIdent(verifiedIndex)))
	if err != nil {
		return nil, err
	}
	defer colRows.Close()

	var columns []string
	for colRows.Next() {
		var seqno, cid int
		var name string
		if err := colRows.Scan(&seqno, &cid, &name); err != nil {
			return nil, err
		}
		columns = append(columns, name)
	}
	return columns, colRows.Err()
}

// sqliteViews mirrors SQLite.py's QueryViews.
func sqliteViews(db *sql.DB) ([]string, error) {
	rows, err := db.Query(`SELECT name FROM sqlite_master WHERE type = 'view'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var names []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, err
		}
		names = append(names, name)
	}
	return names, rows.Err()
}

// sqliteTriggers mirrors SQLite.py's QueryTablesTriggers for a single table.
func sqliteTriggers(db *sql.DB, table string) ([]string, error) {
	rows, err := db.Query(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ?`, table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var names []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, err
		}
		names = append(names, name)
	}
	return names, rows.Err()
}

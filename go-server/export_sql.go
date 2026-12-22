package main

import (
	"bufio"
	"encoding/hex"
	"fmt"
	"io"
	"math"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

// --- SQL INSERT -----------------------------------------------------------

// sqlInsertExportWriter writes one `INSERT INTO <table> (cols) VALUES (...);`
// per row, quoting identifiers and literals for the connection's engine so
// the file can be replayed against a database of the same kind.
type sqlInsertExportWriter struct {
	file       *os.File // nil when writing to a caller-owned io.Writer
	buf        *bufio.Writer
	technology string
	table      string
	colList    string
	overriding bool // PostgreSQL: a GENERATED ALWAYS AS IDENTITY column is written
}

func newSQLInsertExportWriter(outPath, table, technology string) (*sqlInsertExportWriter, error) {
	f, err := createPrivateFile(outPath)
	if err != nil {
		return nil, err
	}
	if table == "" {
		table = "table_name"
	}
	return &sqlInsertExportWriter{file: f, buf: bufio.NewWriter(f), technology: technology, table: table}, nil
}

var (
	plainLowerIdent = regexp.MustCompile(`^[a-z_][a-z0-9_]*$`)
	plainUpperIdent = regexp.MustCompile(`^[A-Z_][A-Z0-9_$]*$`)
	plainMixedIdent = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)
)

func wordSet(words string) map[string]bool {
	set := map[string]bool{}
	for _, w := range strings.Fields(words) {
		set[w] = true
	}
	return set
}

// reservedIdents are words at least one engine refuses as a bare column name.
// They are quoted everywhere: quoting a name that did not need it is harmless.
var reservedIdents = wordSet(`
	access accessible add all alter analyse analyze and any array as asc asensitive asymmetric audit authorization
	backup before begin between bigint binary blob both break browse bulk by
	call cascade case cast change char character check checkpoint close cluster clustered coalesce collate collation
	column comment commit compress compute concurrently condition connect constraint contains containstable continue
	convert create cross cube cume_dist current current_catalog current_connection current_date current_path current_role
	current_schema current_time current_timestamp current_transaction current_user cursor
	database databases date day_hour day_microsecond day_minute day_second dbcc deallocate dec decimal declare default
	deferrable delayed delete dense_rank deny desc describe deterministic disk distinct distinctrow distributed div do
	double drop dual dump
	each else elseif empty enclosed end errlvl escape escaped except exclusive exec execute exists exit explain external
	false fetch file fillfactor filter first_value float float4 float8 for force foreign freetext freetexttable freeze from
	full fulltext function
	generated get glob global goto grant group grouping groups
	having high_priority holdlock hour hour_microsecond hour_minute hour_second
	identified identity identity_insert identitycol if ignore ilike immediate in increment index infile initial initially
	inner inout insensitive insert int int1 int2 int3 int4 int8 integer intersect interval into io_after_gtids
	io_before_gtids is isnull iterate
	join json_table key keys kill
	lag last_value lateral lead leading leave left level like limit linear lineno lines load local localtime
	localtimestamp lock long longblob longtext loop low_priority
	match maxextents maxvalue mediumblob mediumint mediumtext merge middleint minus minute minute_microsecond
	minute_second mlslabel mod mode modifies modify month
	national natural no no_write_to_binlog noaudit nocheck nocompress nonclustered not notnull nowait nth_value ntile null
	nullif number numeric
	of off offline offset offsets on online only open opendatasource openquery openrowset openxml optimize
	optimizer_costs option optionally or order out outer outfile over overlaps
	parameter partition pctfree percent percent_rank pivot placing plan position post_event precision primary print prior
	proc procedure public purge
	raiserror range rank raw read read_write reads readtext real reconfigure recreate recursive references regexp release
	rename repeat replace replication require resignal resource restore restrict return returning returns revert revoke
	right rlike rollback row row_number rowcount rowguidcol rowid rownum rows rule
	save savepoint schema schemas second second_microsecond securityaudit select sensitive separator session session_user
	set setuser share show shutdown signal similar size smallint some spatial specific sql sql_big_result
	sql_calc_found_rows sql_small_result sqlexception sqlstate sqlwarning ssl start starting statistics stored
	straight_join successful symmetric synonym sysdate system system_user
	table tablesample terminated textsize then time timestamp tinyblob tinyint tinytext to top trailing tran transaction
	trigger true truncate try_convert tsequal
	uid undo union unique unlock unpivot unsigned update updatetext usage use user using utc_date utc_time utc_timestamp
	validate value values varbinary varchar varchar2 varcharacter variable variadic varying verbose view virtual
	waitfor when whenever where while window with within write writetext
	xor year year_month zerofill`)

// sqlExportIdent quotes a column name unless it is already a plain,
// unreserved identifier that the engine would fold to the very same name.
func sqlExportIdent(name, technology string) string {
	if reservedIdents[strings.ToLower(name)] {
		return quoteRawIdent(technology, name)
	}
	switch {
	case isMySQLFamily(technology):
		if plainLowerIdent.MatchString(name) {
			return name
		}
		return "`" + strings.ReplaceAll(name, "`", "``") + "`"
	case isMSSQL(technology):
		if plainMixedIdent.MatchString(name) {
			return name
		}
		return "[" + strings.ReplaceAll(name, "]", "]]") + "]"
	case isOracle(technology) || isFirebird(technology):
		if plainUpperIdent.MatchString(name) {
			return name
		}
	default:
		if plainLowerIdent.MatchString(name) {
			return name
		}
	}
	return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
}

// sqlBinary is a value of a binary column, as opposed to text that a driver
// happens to deliver as bytes. Only the column's type tells the two apart:
// the bytes of a blob may well be valid UTF-8.
type sqlBinary []byte

// markBinary wraps the values of a row that come from binary columns.
func markBinary(technology string, types []string, values []any) {
	for i, v := range values {
		b, ok := v.([]byte)
		if !ok {
			continue
		}
		up := strings.ToUpper(typeAt(types, i))
		binary := strings.Contains(up, "BLOB") || strings.Contains(up, "BINARY")
		switch {
		case technology == "sqlite":
			binary = true // text arrives as a string, whatever the declared type
		case technology == "postgresql":
			binary = up == "BYTEA"
		case isMySQLFamily(technology):
			binary = binary || up == "BIT" || up == "GEOMETRY" || up == "VECTOR"
		case isMSSQL(technology):
			binary = binary || up == "IMAGE" || up == "UNIQUEIDENTIFIER"
		case isOracle(technology):
			binary = binary || strings.Contains(up, "RAW")
		}
		if binary {
			values[i] = sqlBinary(b)
		}
	}
}

func sqlBinaryLiteral(b []byte, technology string) string {
	h := hex.EncodeToString(b)
	switch {
	case technology == "postgresql":
		return `'\x` + h + `'`
	case isMSSQL(technology):
		return "0x" + h
	case isOracle(technology):
		return "HEXTORAW('" + h + "')"
	}
	return "X'" + h + "'"
}

// sqlExportLiteral renders one value as a SQL literal for the engine.
func sqlExportLiteral(v any, technology string) string {
	switch x := v.(type) {
	case nil:
		return "NULL"
	case int64:
		return fmt.Sprintf("%d", x)
	case float64:
		if math.IsNaN(x) || math.IsInf(x, 0) {
			// Not a literal anywhere; only PostgreSQL has a spelling for it.
			if technology != "postgresql" {
				return "NULL"
			}
			switch {
			case math.IsNaN(x):
				return "'NaN'::float8"
			case x > 0:
				return "'Infinity'::float8"
			default:
				return "'-Infinity'::float8"
			}
		}
		return formatFloat(x)
	case bool:
		if isMSSQL(technology) || isOracle(technology) {
			if x {
				return "1"
			}
			return "0"
		}
		if x {
			return "TRUE"
		}
		return "FALSE"
	case time.Time:
		layout := "2006-01-02 15:04:05.999999"
		if technology == "postgresql" {
			layout += "-07:00"
		}
		return "'" + x.Format(layout) + "'"
	case []byte:
		if utf8.Valid(x) {
			return sqlExportString(string(x), technology)
		}
		return sqlBinaryLiteral(x, technology)
	case sqlBinary:
		return sqlBinaryLiteral(x, technology)
	case string:
		return sqlExportString(x, technology)
	default:
		return sqlExportString(fmt.Sprintf("%v", x), technology)
	}
}

func sqlExportString(s, technology string) string {
	if isMySQLFamily(technology) {
		s = strings.ReplaceAll(s, `\`, `\\`)
	}
	prefix := ""
	if isMSSQL(technology) {
		// Without N a literal is converted through the database's code page,
		// turning anything outside it into "?".
		for _, r := range s {
			if r > 127 {
				prefix = "N"
				break
			}
		}
	}
	return prefix + "'" + strings.ReplaceAll(s, "'", "''") + "'"
}

// newSQLInsertWriter writes to a writer the caller owns (and closes itself);
// Close only flushes.
func newSQLInsertWriter(out io.Writer, table, technology string) *sqlInsertExportWriter {
	return &sqlInsertExportWriter{buf: bufio.NewWriter(out), technology: technology, table: table}
}

func (w *sqlInsertExportWriter) WriteHeader(cols []string) error {
	quoted := make([]string, len(cols))
	for i, c := range cols {
		quoted[i] = sqlExportIdent(c, w.technology)
	}
	w.colList = strings.Join(quoted, ", ")
	return nil
}

func (w *sqlInsertExportWriter) WriteRow(values []any) error {
	lits := make([]string, len(values))
	for i, v := range values {
		lits[i] = sqlExportLiteral(v, w.technology)
	}
	overriding := ""
	if w.overriding {
		overriding = "OVERRIDING SYSTEM VALUE "
	}
	_, err := fmt.Fprintf(w.buf, "INSERT INTO %s (%s) %sVALUES (%s);\n", w.table, w.colList, overriding, strings.Join(lits, ", "))
	return err
}

func (w *sqlInsertExportWriter) Close() error {
	if err := w.buf.Flush(); err != nil {
		if w.file != nil {
			w.file.Close()
		}
		return err
	}
	if w.file == nil {
		return nil
	}
	return w.file.Close()
}

// --- Source table of a plain SELECT -----------------------------------------

var (
	stripStringsRe  = regexp.MustCompile(`'(?:[^']|'')*'`)
	stripLineCmtRe  = regexp.MustCompile(`--[^\n]*`)
	stripBlockCmtRe = regexp.MustCompile(`(?s)/\*.*?\*/`)
	complexSelectRe = regexp.MustCompile(`(?i)\b(join|union|intersect|except|with)\b`)
	fromWordRe      = regexp.MustCompile(`(?i)\bfrom\b`)
	fromParenRe     = regexp.MustCompile(`(?i)\bfrom\s*\(`)
	identPattern    = "(?:\"[^\"]+\"|`[^`]+`|\\[[^\\]]+\\]|[A-Za-z_][\\w$]*)"
	tableRefRe      = regexp.MustCompile(`(?is)\bfrom\s+(` + identPattern + `(?:\s*\.\s*` + identPattern + `){0,2})(.*)$`)
	aliasRe         = regexp.MustCompile(`(?is)^\s*(?:as\s+)?([A-Za-z_]\w*)(.*)$`)
	clauseStartRe   = regexp.MustCompile(`(?is)^\s*(where|order|group|limit|having|offset|fetch|window|for)\b`)
	startsSelectRe  = regexp.MustCompile(`(?i)^\s*select\b`)
)

// guessSourceTable returns the table a plain single-table SELECT reads from,
// exactly as written (quoting and schema prefix kept), or "" for anything more
// involved -- joins, subqueries, set operations, CTEs, several statements --
// where the source table is ambiguous. Mirrors guessSourceTable in
// frontend/src/grid_copy_as.js.
func guessSourceTable(sqlText string) string {
	flat := stripBlockCmtRe.ReplaceAllString(stripLineCmtRe.ReplaceAllString(stripStringsRe.ReplaceAllString(sqlText, "''"), " "), " ")
	flat = strings.TrimSpace(flat)
	flat = strings.TrimSpace(strings.TrimSuffix(flat, ";"))
	if strings.Contains(flat, ";") || !startsSelectRe.MatchString(flat) || complexSelectRe.MatchString(flat) {
		return ""
	}
	if len(fromWordRe.FindAllString(flat, -1)) != 1 || fromParenRe.MatchString(flat) {
		return ""
	}
	m := tableRefRe.FindStringSubmatch(flat)
	if m == nil {
		return ""
	}
	table := regexp.MustCompile(`\s*\.\s*`).ReplaceAllString(m[1], ".")
	rest := m[2]
	if strings.TrimSpace(rest) == "" || clauseStartRe.MatchString(rest) {
		return table
	}
	if a := aliasRe.FindStringSubmatch(rest); a != nil {
		if clauseStartRe.MatchString(" "+a[1]) && !strings.HasPrefix(strings.ToLower(strings.TrimSpace(rest)), "as ") {
			return ""
		}
		if strings.TrimSpace(a[2]) == "" || clauseStartRe.MatchString(a[2]) {
			return table
		}
	}
	return ""
}

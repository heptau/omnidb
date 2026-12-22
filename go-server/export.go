package main

import (
	"bufio"
	"bytes"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"math"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/xuri/excelize/v2"
	"golang.org/x/text/encoding"
	"golang.org/x/text/encoding/htmlindex"
	"golang.org/x/text/transform"
)

// cleanTempFolder mirrors startup.py's clean_temp_folder(p_all_files=False)
// — deletes anything in tempDir older than a day, skipping .gitkeep. Called
// before every export, same as Python's thread_query does.
func cleanTempFolder(tempDir string) {
	entries, err := os.ReadDir(tempDir)
	if err != nil {
		return
	}
	cutoff := time.Now().Add(-24 * time.Hour)
	for _, e := range entries {
		if e.Name() == ".gitkeep" {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		if info.ModTime().Before(cutoff) {
			_ = os.Remove(filepath.Join(tempDir, e.Name()))
		}
	}
}

// exportExtensions maps a p_cmd_type suffix ("export_<x>") to both the file
// extension written to disk and the download filename extension shown to
// the user — same value for every format here, kept as its own map in case
// that ever needs to diverge.
var exportExtensions = map[string]string{
	"csv":  "csv",
	"tsv":  "tsv",
	"md":   "md",
	"json": "json",
	"xml":  "xml",
	"xlsx": "xlsx",
	"sql":  "sql",
}

func exportFormatSupported(format string) bool {
	_, ok := exportExtensions[format]
	return ok
}

// exportWriter is implemented by each output format — WriteHeader/WriteRow
// are called once per column-list/row as the query streams in, Close
// flushes and finalizes the file (for xlsx, this is where the workbook is
// actually serialized — see xlsxExportWriter).
type exportWriter interface {
	WriteHeader(cols []string) error
	WriteRow(values []any) error
	Close() error
}

// scanRowNative reads one row keeping native Go types (int64/float64/bool/
// string/[]byte/time.Time/nil) rather than formatting to strings — unlike
// scanRowAsStrings/consoleValueToString (built for the query grid/console,
// which always display text), JSON and XLSX exports are more useful when
// numbers stay numbers and NULL stays null instead of becoming "" or "0".
func scanRowNative(rows *sql.Rows, numCols int) ([]any, error) {
	values := make([]any, numCols)
	ptrs := make([]any, numCols)
	for i := range values {
		ptrs[i] = &values[i]
	}
	if err := rows.Scan(ptrs...); err != nil {
		return nil, err
	}
	return values, nil
}

// exportEncodingAliases maps a handful of common Python codec spellings
// (what the CSV-encoding setting was historically populated from — see
// workspace.html's ~100-entry <select>) to names golang.org/x/text/encoding/
// htmlindex actually resolves. Deliberately not exhaustive: htmlindex covers
// the WHATWG encoding list (every encoding a browser needs), which is
// already most of what anyone exporting a CSV in 2026 would realistically
// pick. Anything not in this table or not resolved by htmlindex falls back
// to plain UTF-8 rather than erroring — a wrong-but-readable file beats a
// failed export over a rarely-used legacy code page.
var exportEncodingAliases = map[string]string{
	"latin-1": "iso-8859-1", "latin1": "iso-8859-1", "cp1252": "windows-1252",
	"shift-jis": "shift_jis", "utf8": "utf-8",
}

// utf8BOM is the 3-byte UTF-8 byte-order mark some tools (notably Excel on
// Windows) rely on to auto-detect that a CSV is UTF-8 rather than the
// system's legacy codepage; it's optional in the UTF-8 spec itself and
// invisible everywhere else.
var utf8BOM = []byte{0xEF, 0xBB, 0xBF}

// exportEncodingWriter wraps a file writer to transcode UTF-8 text into the
// user's configured CSV encoding, if recognized (see exportEncodingAliases).
func exportEncodingWriter(f *os.File, name string) *bufio.Writer {
	name = strings.ToLower(strings.TrimSpace(name))
	if name == "" || name == "utf-8" {
		return bufio.NewWriter(f)
	}
	if name == "utf-8-sig" {
		w := bufio.NewWriter(f)
		w.Write(utf8BOM)
		return w
	}
	if alias, ok := exportEncodingAliases[name]; ok {
		name = alias
	}
	enc, err := htmlindex.Get(name)
	if err != nil {
		return bufio.NewWriter(f)
	}
	// A character the legacy encoding lacks becomes a substitute rather than
	// failing the whole export.
	return bufio.NewWriter(transform.NewWriter(f, encoding.ReplaceUnsupported(enc.NewEncoder())))
}

// defaultCSVEncoding is what a new user's CSV/TSV exports use until they pick
// another in Settings: UTF-8 with a BOM, which is what makes Excel read
// non-ASCII text correctly.
const defaultCSVEncoding = "utf-8-sig"

// --- CSV / TSV --------------------------------------------------------

// delimitedExportWriter backs both CSV and TSV — the only difference is the
// delimiter rune (TSV always uses an actual tab, ignoring the user's
// configured CSV delimiter, since that's the entire point of offering it as
// a separate format from "CSV with a custom delimiter").
type delimitedExportWriter struct {
	file *os.File
	buf  *bufio.Writer
	w    *csv.Writer
}

func newDelimitedExportWriter(outPath string, delimiter rune, encodingName string) (*delimitedExportWriter, error) {
	f, err := createPrivateFile(outPath)
	if err != nil {
		return nil, err
	}
	buf := exportEncodingWriter(f, encodingName)
	w := csv.NewWriter(buf)
	w.Comma = delimiter
	return &delimitedExportWriter{file: f, buf: buf, w: w}, nil
}

func (d *delimitedExportWriter) WriteHeader(cols []string) error { return d.w.Write(cols) }

func (d *delimitedExportWriter) WriteRow(values []any) error {
	row := make([]string, len(values))
	for i, v := range values {
		row[i] = formatSQLValue(v)
	}
	return d.w.Write(row)
}

func (d *delimitedExportWriter) Close() error {
	d.w.Flush()
	if err := d.w.Error(); err != nil {
		d.file.Close()
		return err
	}
	if err := d.buf.Flush(); err != nil {
		d.file.Close()
		return err
	}
	return d.file.Close()
}

// --- Markdown -----------------------------------------------------------

type markdownExportWriter struct {
	file *os.File
	buf  *bufio.Writer
	// query is the statement that produced the rows; it is written as a fenced
	// sql block above the table so the file says where its data came from.
	query string
}

func newMarkdownExportWriter(outPath, query string) (*markdownExportWriter, error) {
	f, err := createPrivateFile(outPath)
	if err != nil {
		return nil, err
	}
	return &markdownExportWriter{file: f, buf: bufio.NewWriter(f), query: query}, nil
}

// mdCodeFence returns a backtick fence longer than any run of backticks in s,
// so a query containing ``` cannot close the block early.
func mdCodeFence(s string) string {
	longest, run := 0, 0
	for _, r := range s {
		if r == '`' {
			run++
			if run > longest {
				longest = run
			}
		} else {
			run = 0
		}
	}
	if longest < 3 {
		longest = 2
	}
	return strings.Repeat("`", longest+1)
}

// mdEscape keeps a cell value from breaking the table's row/column
// structure: a literal "|" would otherwise start a new column, and a
// literal newline would otherwise start a new row.
func mdEscape(s string) string {
	s = strings.ReplaceAll(s, "\\", "\\\\")
	s = strings.ReplaceAll(s, "|", "\\|")
	s = strings.ReplaceAll(s, "\r\n", "<br>")
	s = strings.ReplaceAll(s, "\n", "<br>")
	return s
}

func writeMarkdownRow(w *bufio.Writer, cells []string) {
	w.WriteString("|")
	for _, c := range cells {
		w.WriteString(" ")
		w.WriteString(c)
		w.WriteString(" |")
	}
	w.WriteString("\n")
}

func (m *markdownExportWriter) WriteHeader(cols []string) error {
	if q := strings.TrimSpace(m.query); q != "" {
		fence := mdCodeFence(q)
		m.buf.WriteString(fence + "sql\n" + q + "\n" + fence + "\n\n")
	}
	escaped := make([]string, len(cols))
	sep := make([]string, len(cols))
	for i, c := range cols {
		escaped[i] = mdEscape(c)
		sep[i] = "---"
	}
	writeMarkdownRow(m.buf, escaped)
	writeMarkdownRow(m.buf, sep)
	return nil
}

func (m *markdownExportWriter) WriteRow(values []any) error {
	cells := make([]string, len(values))
	for i, v := range values {
		cells[i] = mdEscape(formatSQLValue(v))
	}
	writeMarkdownRow(m.buf, cells)
	return nil
}

func (m *markdownExportWriter) Close() error {
	if err := m.buf.Flush(); err != nil {
		m.file.Close()
		return err
	}
	return m.file.Close()
}

// --- JSON -----------------------------------------------------------------

// jsonExportWriter streams a JSON array of row objects (`[{"col":val,...},
// ...]`) rather than building the whole result set in memory first — column
// order is preserved (unlike marshaling a plain Go map, which encoding/json
// always sorts alphabetically by key).
type jsonExportWriter struct {
	file     *os.File
	buf      *bufio.Writer
	cols     []string
	rowCount int
}

func newJSONExportWriter(outPath string) (*jsonExportWriter, error) {
	f, err := createPrivateFile(outPath)
	if err != nil {
		return nil, err
	}
	return &jsonExportWriter{file: f, buf: bufio.NewWriter(f)}, nil
}

func (j *jsonExportWriter) WriteHeader(cols []string) error {
	j.cols = cols
	_, err := j.buf.WriteString("[")
	return err
}

// jsonSafeValue mirrors formatSQLValue's []byte handling (some drivers hand
// back text/blob columns as []byte) but otherwise keeps native types so
// numbers/booleans/null round-trip as real JSON types, not strings.
func jsonSafeValue(v any) any {
	if b, ok := v.([]byte); ok {
		return string(b)
	}
	// JSON has no NaN/Infinity, and json.Marshal fails the whole export on one.
	if f, ok := v.(float64); ok && (math.IsNaN(f) || math.IsInf(f, 0)) {
		return nil
	}
	return v
}

func (j *jsonExportWriter) WriteRow(values []any) error {
	if j.rowCount > 0 {
		j.buf.WriteString(",")
	}
	j.buf.WriteString("{")
	for i, v := range values {
		if i > 0 {
			j.buf.WriteString(",")
		}
		keyBytes, err := json.Marshal(j.cols[i])
		if err != nil {
			return err
		}
		j.buf.Write(keyBytes)
		j.buf.WriteString(":")
		valBytes, err := json.Marshal(jsonSafeValue(v))
		if err != nil {
			return err
		}
		j.buf.Write(valBytes)
	}
	j.buf.WriteString("}")
	j.rowCount++
	return nil
}

func (j *jsonExportWriter) Close() error {
	j.buf.WriteString("]")
	if err := j.buf.Flush(); err != nil {
		j.file.Close()
		return err
	}
	return j.file.Close()
}

// --- XML ------------------------------------------------------------------

// xmlExportWriter emits <rows><row><field name="col">value</field>...
// </row>...</rows> — deliberately not using the column name as the element
// name itself (e.g. <col>value</col>), since column names aren't guaranteed
// to be valid XML element names (can start with a digit, contain spaces,
// etc.); putting it in a "name" attribute instead sidesteps that entirely.
type xmlExportWriter struct {
	file *os.File
	buf  *bufio.Writer
	cols []string
}

func newXMLExportWriter(outPath string) (*xmlExportWriter, error) {
	f, err := createPrivateFile(outPath)
	if err != nil {
		return nil, err
	}
	return &xmlExportWriter{file: f, buf: bufio.NewWriter(f)}, nil
}

func xmlEscapeString(s string) string {
	var buf bytes.Buffer
	_ = xml.EscapeText(&buf, []byte(s))
	return buf.String()
}

func (x *xmlExportWriter) WriteHeader(cols []string) error {
	x.cols = cols
	_, err := x.buf.WriteString(xml.Header + "<rows>\n")
	return err
}

func (x *xmlExportWriter) WriteRow(values []any) error {
	x.buf.WriteString("  <row>\n")
	for i, v := range values {
		fmt.Fprintf(x.buf, "    <field name=\"%s\">%s</field>\n",
			xmlEscapeString(x.cols[i]), xmlEscapeString(formatSQLValue(v)))
	}
	x.buf.WriteString("  </row>\n")
	return nil
}

func (x *xmlExportWriter) Close() error {
	x.buf.WriteString("</rows>\n")
	if err := x.buf.Flush(); err != nil {
		x.file.Close()
		return err
	}
	return x.file.Close()
}

// --- XLSX -------------------------------------------------------------

// xlsxExportWriter builds the whole workbook in memory via excelize's plain
// API and serializes it once, in Close/SaveAs — unlike the other formats,
// which stream straight to disk. excelize does offer a StreamWriter for
// very large sheets, but it requires managing styles/row buffering
// explicitly; the plain API is far simpler and correct for the query result
// sizes this feature is realistically used for (matches Python's own
// openpyxl write_only workbook only in spirit, not in memory profile — a
// deliberate, documented simplification, not an oversight).
type xlsxExportWriter struct {
	f       *excelize.File
	sheet   string
	row     int
	outPath string
}

func newXLSXExportWriter(outPath string) *xlsxExportWriter {
	f := excelize.NewFile()
	return &xlsxExportWriter{f: f, sheet: f.GetSheetName(0), row: 1, outPath: outPath}
}

func xlsxSafeValue(v any) any {
	if b, ok := v.([]byte); ok {
		return string(b)
	}
	if t, ok := v.(time.Time); ok {
		return t
	}
	return v
}

func (x *xlsxExportWriter) WriteHeader(cols []string) error {
	for i, c := range cols {
		cell, err := excelize.CoordinatesToCellName(i+1, x.row)
		if err != nil {
			return err
		}
		if err := x.f.SetCellValue(x.sheet, cell, c); err != nil {
			return err
		}
	}
	x.row++
	return nil
}

func (x *xlsxExportWriter) WriteRow(values []any) error {
	for i, v := range values {
		cell, err := excelize.CoordinatesToCellName(i+1, x.row)
		if err != nil {
			return err
		}
		if err := x.f.SetCellValue(x.sheet, cell, xlsxSafeValue(v)); err != nil {
			return err
		}
	}
	x.row++
	return nil
}

func (x *xlsxExportWriter) Close() error {
	return x.f.SaveAs(x.outPath)
}

// --- Orchestration ------------------------------------------------------

// newExportWriter opens the right writer for the given format ("csv",
// "tsv", "md", "json", "xml", "xlsx" — the p_cmd_type suffix after
// "export_"). csvEncoding applies to both "csv" and "tsv" (the Settings UI
// labels it "CSV/TSV Encoding" for exactly this reason); csvDelimiter only
// affects "csv" -- "tsv" always uses an actual tab (see
// delimitedExportWriter's doc comment).
func newExportWriter(format, outPath, csvDelimiter, csvEncoding, sqlTable, technology, query string) (exportWriter, error) {
	switch format {
	case "csv":
		delim := ';'
		if csvDelimiter != "" {
			// First character, not first byte; anything encoding/csv would
			// reject (quote, newline, invalid UTF-8) keeps the default.
			if r, _ := utf8.DecodeRuneInString(csvDelimiter); r != utf8.RuneError && r != '"' && r != '\r' && r != '\n' {
				delim = r
			}
		}
		return newDelimitedExportWriter(outPath, delim, csvEncoding)
	case "tsv":
		return newDelimitedExportWriter(outPath, '\t', csvEncoding)
	case "md":
		return newMarkdownExportWriter(outPath, query)
	case "json":
		return newJSONExportWriter(outPath)
	case "xml":
		return newXMLExportWriter(outPath)
	case "xlsx":
		return newXLSXExportWriter(outPath), nil
	case "sql":
		return newSQLInsertExportWriter(outPath, sqlTable, technology)
	default:
		return nil, fmt.Errorf("unsupported export format %q", format)
	}
}

// runExportQuery mirrors thread_query's export_csv/export_xlsx branch —
// fetches the whole result set (no row cap, same as Python's QueryBlock
// loop) and writes it straight to outPath in the requested format.
func runExportQuery(db *sql.DB, sqlText, format, outPath, csvDelimiter, csvEncoding, technology string) error {
	rows, err := db.Query(sqlText)
	if err != nil {
		return err
	}
	defer rows.Close()

	cols, err := rows.Columns()
	if err != nil {
		return err
	}

	writer, err := newExportWriter(format, outPath, csvDelimiter, csvEncoding, guessSourceTable(sqlText), technology, sqlText)
	if err != nil {
		return err
	}
	if err := writer.WriteHeader(cols); err != nil {
		writer.Close()
		return err
	}

	// The text formats print dates and times as their column type reads (see
	// typedDisplayValue); JSON, XLSX and SQL keep the native value.
	colTypes := columnTypeNames(rows, len(cols))
	textFormat := format == "csv" || format == "tsv" || format == "md" || format == "xml"
	for rows.Next() {
		values, err := scanRowNative(rows, len(cols))
		if err != nil {
			writer.Close()
			return err
		}
		for i, v := range values {
			if textFormat {
				values[i] = typedDisplayValue(v, colTypes[i])
			} else {
				values[i] = narrowFloat4(v, colTypes[i])
			}
		}
		if format == "sql" {
			markBinary(technology, colTypes, values)
		}
		if err := writer.WriteRow(values); err != nil {
			writer.Close()
			return err
		}
	}
	if err := rows.Err(); err != nil {
		writer.Close()
		return err
	}

	return writer.Close()
}

// runQueryExport mirrors thread_query's export_csv/export_xlsx branch (now
// generalized to export_tsv/export_md/export_json/export_xml too) —
// delivered through the same Django long-polling queue as every other
// native query route, with the same response shape Python returns
// (v_filename/v_downloadname point at Django's own static/temp serving,
// which this doesn't need to reimplement — see resolveTempDir's comment).
func runQueryExport(upstream *url.URL, cookie string, q queryRequestData, format string, contextCode int, info *ConnectionInfo, who *WhoAmI, clipboard bool) {
	start := time.Now()

	sqlText := q.VSQLCmd
	if len(sqlText) > 0 && sqlText[len(sqlText)-1] == ';' {
		sqlText = sqlText[:len(sqlText)-1]
	}

	if info.ReadOnly {
		if err := checkReadOnlySQL(sqlText); err != nil {
			queueQueryError(upstream, cookie, contextCode, err)
			return
		}
	}

	tempDir, err := resolveTempDir(upstream)
	if err != nil {
		queueQueryError(upstream, cookie, contextCode, err)
		return
	}
	cleanTempFolder(tempDir.TempDir)

	db, err := openNativeQueryTarget(info)
	if err != nil {
		queueQueryError(upstream, cookie, contextCode, err)
		return
	}
	defer db.Close()

	// Copy to clipboard: the browser reads the file back as text, so it is always
	// plain UTF-8 (no BOM, no legacy code page), and a spreadsheet can't be
	// pasted as text -- tab-separated is what spreadsheets accept on paste.
	if clipboard && format == "xlsx" {
		format = "tsv"
	}
	ext := exportExtensions[format]
	fileName, outPath, err := newExportTempFile(tempDir.TempDir, who.UserID, ext)
	if err != nil {
		queueQueryError(upstream, cookie, contextCode, err)
		return
	}

	csvEncoding := who.CSVEncoding
	if csvEncoding == "" {
		csvEncoding = defaultCSVEncoding
	}
	if clipboard {
		csvEncoding = "utf-8"
	}
	csvDelimiter := who.CSVDelimiter
	if csvDelimiter == "" {
		csvDelimiter = ";"
	}

	if err := runExportQuery(db, sqlText, format, outPath, csvDelimiter, csvEncoding, info.Technology); err != nil {
		_ = os.Remove(outPath) // nobody can download a partial export
		queueQueryError(upstream, cookie, contextCode, err)
		return
	}

	if clipboard {
		// The text travels in the response itself: no second request for the
		// temp file (a WebKit fetch of it failed with "Load failed"), and the
		// file never outlives this call.
		const maxClipboardBytes = 32 << 20
		data, readErr := readFileLimited(outPath, maxClipboardBytes)
		_ = os.Remove(outPath)
		if readErr != nil {
			queueQueryError(upstream, cookie, contextCode, readErr)
			return
		}
		queueNativeResponse(cookie, map[string]any{
			"v_code":         responseQueryResult,
			"v_context_code": contextCode,
			"v_error":        false,
			"v_data": map[string]any{
				"v_text":        string(data),
				"v_duration":    formatDuration(time.Since(start)),
				"v_inserted_id": nil,
				"v_con_status":  1,
				"v_chunks":      false,
			},
		})
		return
	}

	queueNativeResponse(cookie, map[string]any{
		"v_code":         responseQueryResult,
		"v_context_code": contextCode,
		"v_error":        false,
		"v_data": map[string]any{
			"v_filename":     tempDir.Path + "/static/temp/" + fileName,
			"v_downloadname": "omnidb_exported." + ext,
			"v_filepath":     outPath,
			"v_duration":     formatDuration(time.Since(start)),
			"v_inserted_id":  nil,
			"v_con_status":   1,
			"v_chunks":       false,
		},
	})
}

// readFileLimited reads a whole file, refusing one larger than limit bytes.
func readFileLimited(path string, limit int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, fmt.Errorf("the result is too large to copy to the clipboard (over %d MB); export it to a file instead", limit>>20)
	}
	return data, nil
}

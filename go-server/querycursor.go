package main

import (
	"context"
	"database/sql"
	"fmt"
	"math"
	"strconv"
	"strings"
	"sync"
	"time"
)

// queryCursor holds one query tab's live result set between HTTP requests —
// mode 0 (run) opens it, mode 1 (fetch more) continues reading from it. This
// mirrors what Django keeps alive on tab_object['omnidatabase'] for the
// lifetime of a query tab, just scoped to Go's own native-engine queries.
//
// tx is non-nil whenever autocommit is off (Python's default: an explicit
// transaction the user must COMMIT/ROLLBACK via the UI, same as running
// against a real psql/mysql client with autocommit disabled) — Go's
// database/sql has no implicit transaction the way some DB-API drivers do,
// so mode 0 has to explicitly db.Begin() to get equivalent semantics.
// Without this, every statement run through Go's native query path would
// commit itself immediately regardless of what the user's autocommit
// setting says, which is a real behavior difference from the Python
// original, not just a cosmetic one.
type queryCursor struct {
	mu         sync.Mutex
	db         *sql.DB
	tx         *sql.Tx
	conn       *sql.Conn // pinned connection for the autocommit path, see startCursor
	rows       *sql.Rows
	cols       []string
	colTypes   []string // DatabaseTypeName for each column
	pending    []string // one already-fetched row held back to detect "more data" without losing it
	autocommit bool

	// cancel aborts whatever QueryContext/ExecContext/rows.Next() call is
	// currently in flight for this cursor (mode 0's initial run, or a later
	// mode-1/mode-2 fetch — all share the same context, since Next() has no
	// context parameter of its own and relies on the one QueryContext was
	// first called with). Set once at cursor creation and never reassigned,
	// so it's safe to read from another goroutine without holding mu — which
	// is the whole point: a goroutine blocked inside a slow query holds mu
	// for the entire call, so anything that needed mu to reach this field
	// would deadlock behind the very query it's trying to interrupt.
	cancel context.CancelFunc
}

var queryCursors sync.Map // map[string]*queryCursor, keyed by cursorKey(clientID, tabID)

// cancelToken wraps a CancelFunc so it can live in a sync.Map that's cleaned
// up with CompareAndDelete — func values aren't comparable in Go (comparing
// two non-nil funcs panics), but pointers to this struct are, which is what
// CompareAndDelete needs to tell "the entry I stored" apart from "a newer
// entry a racing call already replaced it with".
type cancelToken struct{ cancel context.CancelFunc }

// queryCancels holds cancel tokens for a mode-0 query that's still inside its
// initial QueryContext call, before startCursor has anything to publish to
// queryCursors — closing over just the CancelFunc (not c.mu) means a Cancel
// arriving mid-run can interrupt it immediately instead of finding no cursor
// to close and silently doing nothing while the query keeps running on the
// database. Entries are removed as soon as startCursor has either published
// a cursor (whose own c.cancel field takes over from here) or failed.
var queryCancels sync.Map // map[string]*cancelToken, keyed by cursorKey(clientID, tabID)

func cursorKey(clientID, tabID string) string {
	return clientID + "|" + tabID
}

// cancelKeyedQuery aborts whatever's running for this tab right now, whether
// that's a mode-0 query still inside startCursor (via queryCancels) or an
// already-published cursor mid-fetch (via its own c.cancel) — called before
// any attempt to lock a cursor's mu, since the goroutine actually doing the
// work holds that lock for the full duration of the blocking DB call.
func cancelKeyedQuery(key string) {
	if v, ok := queryCancels.Load(key); ok {
		v.(*cancelToken).cancel()
	}
	if v, ok := queryCursors.Load(key); ok {
		if c := v.(*queryCursor); c.cancel != nil {
			c.cancel()
		}
	}
}

// closeCursor releases a tab's held-open connection/result set, if any.
// Safe to call for tabs Go never touched.
func closeCursor(clientID, tabID string) {
	key := cursorKey(clientID, tabID)
	cancelKeyedQuery(key)
	v, ok := queryCursors.LoadAndDelete(key)
	if !ok {
		return
	}
	c := v.(*queryCursor)
	c.mu.Lock()
	defer c.mu.Unlock()
	closeCursorLocked(c)
}

// closeCursorLocked releases a cursor's rows/transaction/connection. An
// uncommitted transaction is rolled back — same as closing a psql session
// with uncommitted changes; abandoning a tab shouldn't silently commit
// whatever was left in flight, and it releases any locks the transaction
// was holding. Safe to call on an already-committed/rolled-back tx (Go's
// sql.Tx.Rollback() is a documented no-op/ErrTxDone in that case, which
// this ignores). Caller must hold c.mu.
func closeCursorLocked(c *queryCursor) {
	if c.cancel != nil {
		c.cancel()
	}
	if c.rows != nil {
		c.rows.Close()
	}
	if c.tx != nil {
		c.tx.Rollback()
	}
	if c.conn != nil {
		c.conn.Close()
	}
	if c.db != nil {
		c.db.Close()
	}
}

// closeCursorsForClient releases every cursor a client still holds open —
// used on /clear_client/ (page unload/reconnect) so an abandoned mid-page
// query doesn't leak an open connection (or an uncommitted transaction's
// locks) indefinitely.
func closeCursorsForClient(clientID string) {
	prefix := clientID + "|"
	// First the runs that have no cursor yet: startCursor checks its context
	// once more after publishing one, so none can slip in behind this.
	queryCancels.Range(func(key, v any) bool {
		if k, ok := key.(string); ok && strings.HasPrefix(k, prefix) {
			v.(*cancelToken).cancel()
		}
		return true
	})
	var keys []string
	queryCursors.Range(func(key, _ any) bool {
		if k, ok := key.(string); ok && strings.HasPrefix(k, prefix) {
			keys = append(keys, k)
		}
		return true
	})
	for _, k := range keys {
		cancelKeyedQuery(k)
		if v, ok := queryCursors.LoadAndDelete(k); ok {
			c := v.(*queryCursor)
			c.mu.Lock()
			closeCursorLocked(c)
			c.mu.Unlock()
		}
	}
}

// startCursor opens a fresh query, replacing (and closing) any previous
// cursor held for this tab — mirrors mode 0 always starting clean.
// autocommit mirrors the frontend's autocommit toggle (Python's
// `v_database.v_connection.v_autocommit = v_autocommit`): when true, the
// query runs directly on db (each statement commits itself immediately,
// same as Go's normal database/sql behavior); when false, it runs inside
// an explicit db.Begin() transaction that stays open until a later mode-3
// (commit) or mode-4 (rollback) request — see commitCursor/rollbackCursor.
func startCursor(clientID, tabID string, db *sql.DB, sqlText string, autocommit bool) (*queryCursor, error) {
	closeCursor(clientID, tabID)

	// Postgres (via pgx's extended query protocol) rejects more than one
	// command in a single prepared statement outright ("cannot insert
	// multiple commands into a prepared statement", SQLSTATE 42601), and
	// running a semicolon-separated script as one driver call is dodgy for
	// every other engine too. So a multi-statement editor run (e.g.
	// "select 1; select 2;") is split the same way the console tab already
	// splits scripts (see splitSQLStatements), every statement but the last
	// runs via Exec, and only the last one's result set becomes this
	// cursor's grid — matching the single-grid-per-run UI the frontend
	// actually has (see go-backend-migration memory).
	statements := splitSQLStatements(sqlText)
	if len(statements) == 0 {
		statements = []string{sqlText}
	}
	last := statements[len(statements)-1]

	// Published to queryCancels before the blocking QueryContext call below,
	// not after — a slow first run (e.g. a SELECT with no WHERE/no index) is
	// exactly the case where a Cancel needs to interrupt something that
	// isn't a queryCursor yet. See queryCancels' own comment.
	key := cursorKey(clientID, tabID)
	ctx, cancel := context.WithCancel(context.Background())
	tok := &cancelToken{cancel: cancel}
	if prev, ok := queryCancels.Swap(key, tok); ok {
		prev.(*cancelToken).cancel() // a run that started at the same moment
	}
	defer queryCancels.CompareAndDelete(key, tok)

	var tx *sql.Tx
	var conn *sql.Conn
	var rows *sql.Rows
	var err error
	if autocommit {
		// Pinned to one physical connection (rather than plain db.Exec/
		// db.Query, which may each hop to a different pooled connection)
		// so session state a later statement might depend on — temp
		// tables, SET, search_path — survives from one statement to the
		// next, same as running them one after another in a real client.
		conn, err = db.Conn(ctx)
		if err == nil {
			for _, stmt := range statements[:len(statements)-1] {
				// codeql[go/sql-injection]: stmt is the user's own typed
				// query-editor SQL, same trust boundary already accepted for
				// this function's sibling alerts (#340-#343) — this is a SQL
				// query tool, running whatever the authenticated owner of the
				// connection typed is the feature, not a privilege boundary
				// crossing.
				if _, err = conn.ExecContext(ctx, stmt); err != nil {
					break
				}
			}
			if err == nil {
				// codeql[go/sql-injection]: last is the user's own typed
				// query-editor SQL, same trust boundary already accepted for
				// this function's sibling alerts (#340-#343, non-autocommit
				// branch below included) — this is a SQL query tool, running
				// whatever the authenticated owner of the connection typed is
				// the feature, not a privilege boundary crossing.
				rows, err = conn.QueryContext(ctx, last)
			}
		}
	} else {
		tx, err = db.BeginTx(ctx, nil)
		if err == nil {
			for _, stmt := range statements[:len(statements)-1] {
				// codeql[go/sql-injection]: stmt is the user's own typed
				// query-editor SQL, same trust boundary already accepted for
				// this function's sibling alerts (#340-#343) — this is a SQL
				// query tool, running whatever the authenticated owner of the
				// connection typed is the feature, not a privilege boundary
				// crossing.
				if _, err = tx.ExecContext(ctx, stmt); err != nil {
					break
				}
			}
			if err == nil {
				// codeql[go/sql-injection]: last is the user's own typed
				// query-editor SQL, same trust boundary already accepted for
				// this function's sibling alerts (#340-#343) — this is a SQL
				// query tool, running whatever the authenticated owner of the
				// connection typed is the feature, not a privilege boundary
				// crossing.
				rows, err = tx.QueryContext(ctx, last)
			}
		}
	}
	if err != nil {
		if tx != nil {
			tx.Rollback()
		}
		if conn != nil {
			conn.Close()
		}
		db.Close()
		return nil, err
	}
	cols, err := rows.Columns()
	if err != nil {
		rows.Close()
		if tx != nil {
			tx.Rollback()
		}
		if conn != nil {
			conn.Close()
		}
		db.Close()
		return nil, err
	}

	colTypes := make([]string, len(cols))
	if rawTypes, err := rows.ColumnTypes(); err == nil {
		for i, t := range rawTypes {
			colTypes[i] = t.DatabaseTypeName()
		}
	}

	c := &queryCursor{db: db, tx: tx, conn: conn, rows: rows, cols: cols, colTypes: colTypes, autocommit: autocommit, cancel: cancel}
	if prev, ok := queryCursors.Swap(key, c); ok {
		p := prev.(*queryCursor)
		p.cancel()
		p.mu.Lock()
		closeCursorLocked(p)
		p.mu.Unlock()
	}
	// Cancelled between the query's return and the line above: whoever did it
	// found no cursor to close.
	if err := ctx.Err(); err != nil {
		if queryCursors.CompareAndDelete(key, c) {
			c.mu.Lock()
			closeCursorLocked(c)
			c.mu.Unlock()
		}
		return nil, err
	}
	return c, nil
}

// continueCursor looks up an already-open cursor for mode 1 (fetch more) and
// returns it with the mutex held. The caller must call c.mu.Unlock() after
// using the cursor. This prevents a concurrent closeCursor (LoadAndDelete +
// rows.Close) from closing the underlying sql.Rows between the map lookup
// and the first rows.Next().
func continueCursor(clientID, tabID string) (*queryCursor, bool) {
	key := cursorKey(clientID, tabID)
	v, ok := queryCursors.Load(key)
	if !ok {
		return nil, false
	}
	c := v.(*queryCursor)
	c.mu.Lock()
	// Re-check: closeCursor may have deleted it, or a re-run may have
	// replaced it, between Load and Lock. Only the cursor whose mutex is held
	// may be returned -- handing back a replacement would make the caller
	// unlock a mutex it never locked (a fatal, unrecoverable runtime error).
	v, ok = queryCursors.Load(key)
	if !ok || v.(*queryCursor) != c {
		c.mu.Unlock()
		return nil, false
	}
	return c, true
}

// commitCursor mirrors mode 3 (COMMIT) — found=false means there's no
// Go-held cursor for this tab (autocommit was on, so there's nothing to
// commit, or this tab's connection isn't Go-native), which the caller
// treats as "nothing to do here, let Django's own thread_query handle it
// like before."
func commitCursor(clientID, tabID string) (found bool, err error) {
	key := cursorKey(clientID, tabID)
	v, ok := queryCursors.LoadAndDelete(key)
	if !ok {
		return false, nil
	}
	c := v.(*queryCursor)
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.rows != nil {
		c.rows.Close()
	}
	if c.tx != nil {
		err = c.tx.Commit()
	}
	closeCursorLocked(c)
	return true, err
}

// rollbackCursor mirrors mode 4 (ROLLBACK) — same shape as commitCursor.
func rollbackCursor(clientID, tabID string) (found bool, err error) {
	key := cursorKey(clientID, tabID)
	v, ok := queryCursors.LoadAndDelete(key)
	if !ok {
		return false, nil
	}
	c := v.(*queryCursor)
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.rows != nil {
		c.rows.Close()
	}
	if c.tx != nil {
		err = c.tx.Rollback()
	}
	closeCursorLocked(c)
	return true, err
}

// fetchBlock reads up to blockSize rows, returning lastBlock=true once the
// result set is exhausted. It peeks one row past the block to tell whether
// more data remains, buffering that row in c.pending so the next call (or a
// later mode-1 request) picks it up first instead of losing it.
func (c *queryCursor) fetchBlock(blockSize int) (rowsOut [][]string, lastBlock bool, err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.fetchBlockLocked(blockSize)
}

// fetchBlockLocked is fetchBlock's inner body, callable while c.mu is already
// held. Used by continueCursorFetchBlock to avoid a TOCTOU race with
// closeCursor (LoadAndDelete + rows.Close) between the map lookup and the
// first rows.Next().
func (c *queryCursor) fetchBlockLocked(blockSize int) (rowsOut [][]string, lastBlock bool, err error) {
	out := make([][]string, 0, blockSize)
	if c.pending != nil {
		out = append(out, c.pending)
		c.pending = nil
	}

	for len(out) < blockSize {
		if !c.rows.Next() {
			return out, true, c.rows.Err()
		}
		row, err := scanRowAsStringsTyped(c.rows, len(c.cols), c.colTypes)
		if err != nil {
			return nil, false, err
		}
		out = append(out, row)
	}

	if c.rows.Next() {
		row, err := scanRowAsStringsTyped(c.rows, len(c.cols), c.colTypes)
		if err != nil {
			return nil, false, err
		}
		c.pending = row
		return out, false, nil
	}
	return out, true, c.rows.Err()
}

func scanRowAsStrings(rows *sql.Rows, numCols int) ([]string, error) {
	return scanRowAsStringsTyped(rows, numCols, nil)
}

// scanRowAsStringsTyped is scanRowAsStrings with each column's
// DatabaseTypeName (see columnTypeNames) to format date/time and float4
// values the way their type reads — see typedDisplayValue.
func scanRowAsStringsTyped(rows *sql.Rows, numCols int, types []string) ([]string, error) {
	values := make([]any, numCols)
	ptrs := make([]any, numCols)
	for i := range values {
		ptrs[i] = &values[i]
	}
	if err := rows.Scan(ptrs...); err != nil {
		return nil, err
	}

	out := make([]string, numCols)
	for i, v := range values {
		out[i] = formatSQLValue(typedDisplayValue(v, typeAt(types, i)))
	}
	return out, nil
}

// columnTypeNames returns each result column's DatabaseTypeName ("" where
// the driver reports none).
func columnTypeNames(rows *sql.Rows, numCols int) []string {
	out := make([]string, numCols)
	if types, err := rows.ColumnTypes(); err == nil {
		for i, t := range types {
			if i < numCols {
				out[i] = t.DatabaseTypeName()
			}
		}
	}
	return out
}

func typeAt(types []string, i int) string {
	if i < len(types) {
		return types[i]
	}
	return ""
}

// narrowFloat4 undoes a driver widening a 4-byte float to float64 (pgx does
// for PostgreSQL real): 0.1::real would otherwise read 0.10000000149011612.
func narrowFloat4(v any, dbType string) any {
	if x, ok := v.(float64); ok && strings.EqualFold(dbType, "FLOAT4") {
		if y, err := strconv.ParseFloat(strconv.FormatFloat(x, 'g', -1, 32), 64); err == nil {
			return y
		}
	}
	return v
}

// typedDisplayValue turns a date/time value into the text its column type
// reads as: a date has no time of day and a zone-less timestamp no UTC
// offset (drivers hand all of them back as a time.Time, which the generic
// layout in formatSQLValue rendered as "2024-01-15 00:00:00+00:00"). Other
// values pass through (float4 narrowed, see narrowFloat4).
func typedDisplayValue(v any, dbType string) any {
	t, ok := v.(time.Time)
	if !ok {
		return narrowFloat4(v, dbType)
	}
	up := strings.ToUpper(dbType)
	switch {
	case up == "" || strings.Contains(up, "TZ") || strings.Contains(up, "ZONE") || strings.Contains(up, "OFFSET"):
		return v // unknown or zone-aware: keep the offset
	case up == "DATE":
		// Oracle's DATE carries a time of day.
		if t.Hour() == 0 && t.Minute() == 0 && t.Second() == 0 && t.Nanosecond() == 0 {
			return t.Format("2006-01-02")
		}
		return t.Format("2006-01-02 15:04:05")
	case up == "TIME":
		return t.Format("15:04:05.999999")
	default:
		return t.Format("2006-01-02 15:04:05.999999")
	}
}

// formatSQLValue mirrors how the existing Python DataTable/DB-API layer
// ends up serializing values into the JSON grid payload — everything
// becomes a display string, NULL becomes "" (there's no separate "is this
// null" flag in the wire format, matching the Python side).
func formatSQLValue(v any) string {
	switch x := v.(type) {
	case nil:
		return ""
	case []byte:
		return string(x)
	case sqlBinary:
		return string(x)
	case string:
		return x
	case int64:
		return fmt.Sprintf("%d", x)
	case float64:
		return formatFloat(x)
	case float32:
		if y, err := strconv.ParseFloat(strconv.FormatFloat(float64(x), 'g', -1, 32), 64); err == nil {
			return formatFloat(y)
		}
		return fmt.Sprintf("%v", x)
	case bool:
		if x {
			return "true"
		}
		return "false"
	case time.Time:
		return x.Format("2006-01-02 15:04:05.999999-07:00")
	default:
		return fmt.Sprintf("%v", x)
	}
}

// formatFloat renders a float the way a database client shows it: plain
// decimal notation for everyday magnitudes (%g switches to an exponent from
// 1e+06 up, turning 2500000 into "2.5e+06" in grids and exports), and the
// shortest round-tripping exponent form only for the extremes.
func formatFloat(x float64) string {
	if abs := math.Abs(x); abs != 0 && (abs < 1e-6 || abs >= 1e21) || math.IsNaN(x) || math.IsInf(x, 0) {
		return strconv.FormatFloat(x, 'g', -1, 64)
	}
	return strconv.FormatFloat(x, 'f', -1, 64)
}

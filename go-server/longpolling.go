package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"runtime/debug"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"

	"omnidb-server/i18n"
)

// requestType/response mirror the IntEnum values in polling.py — only the
// ones this file's handlers actually branch on.
const (
	requestTypeQuery         = 1
	requestTypeQueryEditData = 4
	requestTypeSaveEditData  = 5
	requestTypeCancelThread  = 6
	requestTypeCloseTab      = 8
	requestTypeConsole       = 10
	requestTypeTerminal      = 11
	// The JS enums (query.js's v_queryRequestCodes/v_queryResponseCodes)
	// already spell out Ping=12/Pong=13 — dead values neither side ever
	// sends, but the numbering still has to line up with them, so the notify
	// codes take the first slots past those instead of the next free ones
	// here.
	requestTypeNotifyListen = 13

	responseQueryResult         = 1
	responseQueryEditDataResult = 2
	responseSaveEditDataResult  = 3
	responsePasswordRequired    = 5
	responseMessageException    = 7
	responseConsoleResult       = 11
	responseTerminalResult      = 12
	responseNotifyMessage       = 14
)

// pgAuthFailedSQLState is Postgres's SQLSTATE for "password authentication
// failed" — covers both a wrong/expired stored password and an empty one
// (which is what gets sent when every .pgpass lookup came up empty: pgx's
// own, plus applyPgpassPassword's relay for the sandboxed macOS build, see
// pgpass_resolve.go. pgconn/config.go swallows a passfile read error rather
// than surfacing it, so the connection just proceeds with a blank password
// and the server rejects it the same way it would any other wrong one).
// Routing it to the frontend's password prompt is what gives the user
// somewhere to act on it — including that prompt's "grant access to
// .pgpass" button, which is the whole recovery path on a sandboxed build.
const pgAuthFailedSQLState = "28P01"

type createRequestBody struct {
	VCode        int             `json:"v_code"`
	VContextCode int             `json:"v_context_code"`
	VData        json.RawMessage `json:"v_data"`
}

type editDataFetchRequestData struct {
	VDBIndex json.Number `json:"v_db_index"`
	VTabID   string      `json:"v_tab_id"`
	VTable   string      `json:"v_table"`
	VSchema  string      `json:"v_schema"`
	VFilter  string      `json:"v_filter"`
	// json.Number, not int. edit_data.js reads this straight off a <select>
	// element, so it arrives as the JSON string "10" rather than the number
	// 10 — and unmarshalling a string into an int is an error, which used to
	// drop the whole request into the no-upstream fallback and report "This
	// feature is not available." json.Number accepts both spellings, same as
	// VDBIndex right above it, which is quoted for exactly the same reason.
	VCount   json.Number         `json:"v_count"`
	VPKList  []editDataColumnRef `json:"v_pk_list"`
	VColumns []editDataColumnRef `json:"v_columns"`
}

// rowLimit is the LIMIT for the fetch — the "Query N rows" dropdown. A
// missing or unparseable value falls back to the dropdown's own default
// rather than failing the request or fetching the whole table.
func (q editDataFetchRequestData) rowLimit() int {
	n, err := q.VCount.Int64()
	if err != nil || n <= 0 {
		return 10
	}
	return int(n)
}

type editDataSaveRequestData struct {
	VDBIndex  json.Number         `json:"v_db_index"`
	VTabID    string              `json:"v_tab_id"`
	VTable    string              `json:"v_table"`
	VSchema   string              `json:"v_schema"`
	VDataRows [][]*string         `json:"v_data_rows"`
	VRowsInfo []editDataRowInfo   `json:"v_rows_info"`
	VColumns  []editDataColumnRef `json:"v_columns"`
}

type queryRequestData struct {
	VSQLCmd     string      `json:"v_sql_cmd"`
	VCmdType    *string     `json:"v_cmd_type"`
	VDBIndex    json.Number `json:"v_db_index"`
	VTabID      string      `json:"v_tab_id"`
	VMode       int         `json:"v_mode"`
	VAllData    bool        `json:"v_all_data"`
	VAutocommit bool        `json:"v_autocommit"`
	VTabDBID    *int64      `json:"v_tab_db_id"`
	VLogQuery   *bool       `json:"v_log_query"`
	VSQLSave    string      `json:"v_sql_save"`
	VTabTitle   string      `json:"v_tab_title"`
}

// notifyRequestData is the Notify panel's "start listening on this tab"
// payload — same tab-scoped shape as every other long-lived request type.
type notifyRequestData struct {
	VDBIndex json.Number `json:"v_db_index"`
	VTabID   string      `json:"v_tab_id"`
}

// databaseIndexInt is the saved connection's id, needed to look the tab's
// persisted channels up in the app db — same "v_db_index is the connection
// id" identity every other request type here relies on.
func (q notifyRequestData) databaseIndexInt() int64 {
	n, _ := q.VDBIndex.Int64()
	return n
}

type consoleRequestData struct {
	VSQLCmd     string      `json:"v_sql_cmd"`
	VDBIndex    json.Number `json:"v_db_index"`
	VTabID      string      `json:"v_tab_id"`
	VMode       int         `json:"v_mode"`
	VAutocommit bool        `json:"v_autocommit"`
}

// databaseIndexInt parses v_db_index the same way ConsoleHistory's
// connection_id needs it — see appdb_workspace.go's fetchConsoleHistory
// comment on why p_database_index/v_conn_id are always the same value.
func (q consoleRequestData) databaseIndexInt() int64 {
	n, _ := q.VDBIndex.Int64()
	return n
}

// databaseIndexInt is queryRequestData's counterpart, same reasoning —
// needed by logQueryHistory's connection_id.
func (q queryRequestData) databaseIndexInt() int64 {
	n, _ := q.VDBIndex.Int64()
	return n
}

// formatDuration mirrors polling.py's GetDuration for the common case
// (under a second) — cosmetic display text only, not parsed by the
// frontend, so exact float-formatting parity with Python's str() isn't
// required.
func formatDuration(d time.Duration) string {
	if d < time.Second {
		return fmt.Sprintf("%g ms", float64(d.Microseconds())/1000.0)
	}
	total := int(d.Seconds())
	hours := total / 3600
	minutes := (total % 3600) / 60
	seconds := total % 60
	return fmt.Sprintf("%02d:%02d:%02d", hours, minutes, seconds)
}

// decodeRequestData decodes one create_request payload, saying so in the log
// when it can't.
//
// A malformed payload for a live request type is a contract bug between the
// frontend and this handler; a genuinely unrecognized v_code is a
// confirmed-dead Django-only path. Both end up at the same fallback, and the
// user sees the same "This feature is not available." either way — which is
// precisely how a string-vs-int mismatch on v_count managed to hide the whole
// Edit Data feature without leaving a trace anywhere. The two are still
// handled the same; at least the first one now leaves a log line.
func decodeRequestData(vCode int, data json.RawMessage, out any) bool {
	if err := json.Unmarshal(data, out); err != nil {
		log.Printf("create_request: v_code %d payload rejected: %v", vCode, err)
		return false
	}
	return true
}

// handleCreateRequest serves /create_request/ — this proxy's dispatch point
// for every real, still-used request type (Query/Console/QueryEditData/
// SaveEditData/Terminal/CancelThread/CloseTab). The remaining IntEnum values
// in Python's own requestType (Debug, Script, Execute,
// AdvancedObjectSearch) are confirmed dead in the shipped frontend: Script/
// Execute are never sent by any JS; AdvancedObjectSearch's own JS called
// queryAdvancedObjectSearch/checkAdvancedObjectSearchStatus, which existed
// nowhere in the static tree, and that JS is deleted now (its menu entry had
// been commented out, so nothing could reach it). Debug *was* reachable (a "Debug
// Function"/"Debug Procedure" tree menu entry called it) but had no handler
// here — it silently fell through to this no-op fallback — and has since
// been removed outright, menu entries included, rather than left as a
// dead-end. So falling through to Django's own create_request for a
// genuinely unrecognized v_code is a defensive no-op, not a real feature
// gap.
//
// Delivery of the result goes through this process's own native long-poll
// queue now (see native_polling.go's queueNativeResponse), not Django's —
// /long_polling/ and /client_keep_alive/ are native too (main.go), so
// there's no more risk of a stuck Django-side lock to worry about.
func handleCreateRequest(upstream *url.URL, fallback http.Handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		raw, err := readFormData(r)
		if err != nil || raw == "" {
			fallback.ServeHTTP(w, r)
			return
		}

		var body createRequestBody
		if err := json.Unmarshal([]byte(raw), &body); err != nil {
			fallback.ServeHTTP(w, r)
			return
		}

		clientID := nativeSessionCookieValue(r)

		// Terminal requests are structurally separate in Python too (checked
		// before the Query/Console/EditData dispatch, no v_database
		// involved) — see terminal.go's package comment.
		if handleCreateRequestTerminal(w, r, upstream, clientID, body) {
			return
		}

		// CancelThread/CloseTab are fully native now — every request type
		// that could still be running server-side (Query/Console/EditData/
		// Terminal) is Go-native, so there's nothing left for Django's own
		// create_request to do for these two codes (its only other
		// consumer, AdvancedObjectSearch's thread-pool cancel, is gone —
		// see this function's package comment).
		if body.VCode == requestTypeCancelThread {
			var tabID string
			if json.Unmarshal(body.VData, &tabID) == nil {
				closeCursor(clientID, tabID)
				closeConsoleSession(clientID, tabID)
				closeTerminalSession(clientID, tabID)
				closeNotifySession(clientID, tabID)
			}
			writeEnvelope(w, "", false, -1)
			return
		}
		if body.VCode == requestTypeCloseTab {
			var closes []struct {
				TabID   string `json:"tab_id"`
				TabDBID *int64 `json:"tab_db_id"`
			}
			if json.Unmarshal(body.VData, &closes) == nil {
				for _, c := range closes {
					closeCursor(clientID, c.TabID)
					closeConsoleSession(clientID, c.TabID)
					closeTerminalSession(clientID, c.TabID)
					closeNotifySession(clientID, c.TabID)
					if c.TabDBID != nil {
						deleteTabRow(upstream, r.Header.Get("Cookie"), *c.TabDBID)
					}
				}
			}
			writeEnvelope(w, "", false, -1)
			return
		}

		if body.VCode == requestTypeNotifyListen {
			var q notifyRequestData
			if !decodeRequestData(body.VCode, body.VData, &q) {
				fallback.ServeHTTP(w, r)
				return
			}
			cookie := r.Header.Get("Cookie")
			info, err := resolveConnection(upstream, cookie, q.VDBIndex.String())
			if err != nil || !info.Found {
				fallback.ServeHTTP(w, r)
				return
			}
			if notifySupportedTechnology(info.Technology) {
				applyRememberedPassword(r, q.VDBIndex.String(), info)
				goRecover(func() { runNotifyStart(upstream, cookie, clientID, q, body.VContextCode, info) })
			} else {
				// The panel already refuses to start listening for these
				// engines (it shows an explicit "not supported" tab instead),
				// so this is defence in depth against a stale frontend —
				// answer on the existing error channel and never open a
				// session at all.
				queueNativeResponse(cookie, map[string]any{
					"v_code":         responseMessageException,
					"v_context_code": body.VContextCode,
					"v_error":        true,
					"v_data":         fmt.Sprintf("NOTIFY-style channels are not supported for %s connections.", info.Technology),
				})
			}
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte("{}"))
			return
		}

		if body.VCode == requestTypeConsole {
			var q consoleRequestData
			if !decodeRequestData(body.VCode, body.VData, &q) {
				fallback.ServeHTTP(w, r)
				return
			}
			cookie := r.Header.Get("Cookie")
			who, err := resolveIdentity(upstream, cookie)
			if err != nil || !who.Authenticated {
				fallback.ServeHTTP(w, r)
				return
			}
			info, err := resolveConnection(upstream, cookie, q.VDBIndex.String())
			if err != nil || !info.Found || !nativeQueryTechnology(info.Technology) {
				fallback.ServeHTTP(w, r)
				return
			}
			applyRememberedPassword(r, q.VDBIndex.String(), info)
			applyActiveDatabaseOverride(r, q.VTabID, info)

			lang := i18n.ResolveLanguage(who.Language, r.Header.Get("Accept-Language"))
			goRecover(func() { runConsole(lang, upstream, cookie, clientID, q, body.VContextCode, info, who.UserID) })
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte("{}"))
			return
		}

		if body.VCode == requestTypeQueryEditData {
			var q editDataFetchRequestData
			if !decodeRequestData(body.VCode, body.VData, &q) {
				fallback.ServeHTTP(w, r)
				return
			}
			cookie := r.Header.Get("Cookie")
			info, err := resolveConnection(upstream, cookie, q.VDBIndex.String())
			if err != nil || !info.Found || !nativeQueryTechnology(info.Technology) {
				fallback.ServeHTTP(w, r)
				return
			}
			applyRememberedPassword(r, q.VDBIndex.String(), info)
			applyActiveDatabaseOverride(r, q.VTabID, info)

			goRecover(func() { runEditDataFetch(upstream, cookie, q, body.VContextCode, info) })
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte("{}"))
			return
		}

		if body.VCode == requestTypeSaveEditData {
			var q editDataSaveRequestData
			if !decodeRequestData(body.VCode, body.VData, &q) {
				fallback.ServeHTTP(w, r)
				return
			}
			cookie := r.Header.Get("Cookie")
			info, err := resolveConnection(upstream, cookie, q.VDBIndex.String())
			if err != nil || !info.Found || !nativeQueryTechnology(info.Technology) {
				fallback.ServeHTTP(w, r)
				return
			}
			applyRememberedPassword(r, q.VDBIndex.String(), info)
			applyActiveDatabaseOverride(r, q.VTabID, info)

			goRecover(func() { runEditDataSave(upstream, cookie, q, body.VContextCode, info) })
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte("{}"))
			return
		}

		if body.VCode != requestTypeQuery {
			fallback.ServeHTTP(w, r)
			return
		}

		var q queryRequestData
		if !decodeRequestData(body.VCode, body.VData, &q) {
			fallback.ServeHTTP(w, r)
			return
		}

		cookie := r.Header.Get("Cookie")

		// "copy_<fmt>" is the same export, delivered to the clipboard instead of a file.
		if q.VCmdType != nil && (strings.HasPrefix(*q.VCmdType, "export_") || strings.HasPrefix(*q.VCmdType, "copy_")) {
			clipboard := strings.HasPrefix(*q.VCmdType, "copy_")
			format := strings.TrimPrefix(strings.TrimPrefix(*q.VCmdType, "export_"), "copy_")
			if !exportFormatSupported(format) {
				fallback.ServeHTTP(w, r)
				return
			}
			info, err := resolveConnection(upstream, cookie, q.VDBIndex.String())
			if err != nil || !info.Found || !nativeQueryTechnology(info.Technology) {
				fallback.ServeHTTP(w, r)
				return
			}
			applyRememberedPassword(r, q.VDBIndex.String(), info)
			applyActiveDatabaseOverride(r, q.VTabID, info)

			who, err := resolveIdentity(upstream, cookie)
			if err != nil || !who.Authenticated {
				fallback.ServeHTTP(w, r)
				return
			}

			goRecover(func() { runQueryExport(upstream, cookie, q, format, body.VContextCode, info, who, clipboard) })
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte("{}"))
			return
		}

		// Mode 3/4 (COMMIT/ROLLBACK) act on whatever cursor/transaction a
		// prior mode-0 request already opened for this tab — no new
		// connection to resolve. If there's no Go-held cursor (autocommit
		// was on, so nothing is open, or this tab's connection isn't
		// Go-native to begin with), there's nothing for Go to do here; let
		// Django's own thread_query handle it exactly like before this
		// phase existed.
		if q.VMode == 3 || q.VMode == 4 {
			if handleCommitOrRollback(upstream, cookie, clientID, q, body.VContextCode) {
				w.Header().Set("Content-Type", "application/json")
				w.Write([]byte("{}"))
				return
			}
			fallback.ServeHTTP(w, r)
			return
		}

		// Mode 2 / v_all_data ("fetch everything") streams the rest of the
		// tab's already-open result set back in chunks over the same
		// long-polling channel, continuing from wherever mode 0 (or a prior
		// mode 1) left off — see runNativeQueryAllData. A requestTypeCancelThread
		// arriving mid-stream does interrupt it — see queryCursor.cancel's
		// comment in querycursor.go for how.
		// A mode-0 request is always a fresh run, even when it also carries
		// v_all_data (Explain / Explain Analyze send both): there is no
		// cursor to continue yet, so treating it as a fetch-everything
		// request returned an empty result and left the Explain view blank.
		if q.VMode == 2 || (q.VAllData && q.VMode != 0) {
			info, err := resolveConnection(upstream, cookie, q.VDBIndex.String())
			if err != nil || !info.Found || !nativeQueryTechnology(info.Technology) {
				fallback.ServeHTTP(w, r)
				return
			}

			goRecover(func() { runNativeQueryAllData(upstream, cookie, clientID, q, body.VContextCode) })
			w.Header().Set("Content-Type", "application/json")
			w.Write([]byte("{}"))
			return
		}

		info, err := resolveConnection(upstream, cookie, q.VDBIndex.String())
		if err != nil || !info.Found || !nativeQueryTechnology(info.Technology) {
			fallback.ServeHTTP(w, r)
			return
		}

		who, err := resolveIdentity(upstream, cookie)
		if err != nil || !who.Authenticated {
			fallback.ServeHTTP(w, r)
			return
		}

		applyRememberedPassword(r, q.VDBIndex.String(), info)
		applyActiveDatabaseOverride(r, q.VTabID, info)
		goRecover(func() { runNativeQuery(upstream, cookie, clientID, q, body.VContextCode, info, who.UserID) })

		// Matches create_request's own contract: the real result always
		// arrives later via /long_polling/, this response body is ignored
		// by the frontend (see long_polling.js's createRequest()).
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte("{}"))
	}
}

// nativeQueryTechnology reports whether Go owns query execution for a given
// connection's engine — everything else still proxies to Django's own
// thread_query/long_polling machinery unchanged.
func nativeQueryTechnology(technology string) bool {
	return technology == "sqlite" || technology == "postgresql" || isMySQLFamily(technology) || isOracle(technology) || isMSSQL(technology) || isFirebird(technology)
}

// openNativeQueryTarget opens the right native driver for mode-0 (fresh
// query) requests, dispatching on the connection's engine — the cursor
// machinery itself (queryCursor, fetchBlock, ...) is already
// database/sql-generic and needs no per-engine branching beyond this.
func openNativeQueryTarget(info *ConnectionInfo) (*sql.DB, error) {
	if info.Technology == "postgresql" {
		return openPostgreSQLTarget(info)
	}
	if isMySQLFamily(info.Technology) {
		return openMySQLTarget(info)
	}
	if isOracle(info.Technology) {
		return openOracleTarget(info)
	}
	if isMSSQL(info.Technology) {
		return openMSSQLTarget(info)
	}
	if isFirebird(info.Technology) {
		return openFirebirdTarget(info)
	}
	if info.ReadOnly {
		return openSQLiteTargetReadOnly(info.Database)
	}
	return openSQLiteTarget(info.Database)
}

// runNativeQuery executes (or continues) a query and delivers its result via
// Django's real long-polling queue, same as Django's own thread_query would.
// info is the connection already resolved (and ownership-checked) by the
// caller before spawning this goroutine — mode 1 doesn't strictly need it
// (the cursor is already open), but resolving it up front keeps this
// function's error handling uniform between modes.
func runNativeQuery(upstream *url.URL, cookie, clientID string, q queryRequestData, contextCode int, info *ConnectionInfo, userID int) {
	const blockSize = 100
	start := time.Now()

	sqlText := q.VSQLCmd
	if len(sqlText) > 0 && sqlText[len(sqlText)-1] == ';' {
		sqlText = sqlText[:len(sqlText)-1]
	}

	// History only records the actual run (mode 0) — mode 1's later
	// "fetch more" calls read further rows off the same already-open
	// cursor, not a new query, and would otherwise duplicate this entry on
	// every block.
	logHistory := func(status string) {
		if q.VMode == 0 {
			logQueryHistory(upstream, userID, q.databaseIndexInt(), sqlText, status, start, time.Now())
		}
	}

	var cursor *queryCursor
	var err error
	var rows [][]string
	var cursorExhausted bool
	if q.VMode == 0 {
		if info.ReadOnly {
			if roErr := checkReadOnlySQL(sqlText); roErr != nil {
				queueQueryError(upstream, cookie, contextCode, roErr)
				logHistory("error")
				return
			}
		}
		db, openErr := openNativeQueryTarget(info)
		if openErr != nil {
			queueQueryError(upstream, cookie, contextCode, openErr)
			logHistory("error")
			return
		}
		cursor, err = startCursor(clientID, q.VTabID, db, sqlText, q.VAutocommit)
		if err != nil {
			queueQueryError(upstream, cookie, contextCode, err)
			logHistory("error")
			return
		}
		rows, cursorExhausted, err = cursor.fetchBlock(blockSize)
	} else {
		var ok bool
		cursor, ok = continueCursor(clientID, q.VTabID)
		if !ok {
			if q.VMode == 1 {
				// The first block already drained (and closed) an autocommit
				// cursor, yet the frontend offers "fetch more" from 50 rows
				// up: there is simply nothing left, same answer as
				// runNativeQueryAllData gives.
				queueNativeResponse(cookie, map[string]any{
					"v_code":         responseQueryResult,
					"v_context_code": contextCode,
					"v_error":        false,
					"v_data": map[string]any{
						"v_col_names":      []string{},
						"v_col_types":      []string{},
						"v_data":           [][]string{},
						"v_last_block":     true,
						"v_duration":       formatDuration(time.Since(start)),
						"v_notices":        "",
						"v_notices_length": 0,
						"v_inserted_id":    nil,
						"v_status":         nil,
						"v_con_status":     1,
						"v_chunks":         true,
					},
				})
				return
			}
			queueQueryError(upstream, cookie, contextCode, fmt.Errorf("no open query for this tab, please re-run it"))
			return
		}
		rows, cursorExhausted, err = cursor.fetchBlockLocked(blockSize)
		cursor.mu.Unlock()
	}
	if err != nil {
		closeCursor(clientID, q.VTabID)
		queueQueryError(upstream, cookie, contextCode, err)
		logHistory("error")
		return
	}
	logHistory("success")

	var insertedID any // nil unless a tab row is created/updated below
	logQuery := q.VLogQuery != nil && *q.VLogQuery
	if q.VMode == 0 && logQuery {
		appdb, openErr := openAppDB(upstream)
		if openErr == nil {
			defer appdb.Close()
			newID, saveErr := saveTab(appdb, int64(userID), q.VTabDBID, q.databaseIndexInt(), q.VTabTitle, q.VSQLSave)
			if saveErr == nil {
				insertedID = newID
			} else {
				log.Printf("saveTab: %v", saveErr)
			}
		} else {
			log.Printf("saveTab: open appdb: %v", openErr)
		}
	}

	// Only auto-close on exhaustion when there's no explicit transaction to
	// preserve (autocommit on, or continuing an already-committed/rolled-
	// back cursor). With autocommit off, the whole point of the open
	// transaction is that it stays open — including a DML statement that
	// returns zero rows (UPDATE/DELETE/INSERT) and so looks "exhausted"
	// immediately — until the user explicitly COMMITs or ROLLBACKs (mode
	// 3/4) or closes the tab. Closing it here on exhaustion would silently
	// roll back every write the moment it ran, which is exactly the
	// autocommit-off contract this cursor exists to prevent.
	if cursorExhausted && cursor.autocommit {
		closeCursor(clientID, q.VTabID)
	}

	queueNativeResponse(cookie, map[string]any{
		"v_code":         responseQueryResult,
		"v_context_code": contextCode,
		"v_error":        false,
		"v_data": map[string]any{
			"v_col_names":      cursor.cols,
			"v_col_types":      cursor.colTypes,
			"v_data":           rows,
			"v_last_block":     true,
			"v_duration":       formatDuration(time.Since(start)),
			"v_notices":        "",
			"v_notices_length": 0,
			"v_inserted_id":    insertedID,
			"v_status":         nil,
			"v_con_status":     1,
			"v_chunks":         true,
		},
	})
}

// allDataBlockSize mirrors thread_query's mode-2 QueryBlock chunk size
// (10000 — bigger than the 50-row interactive block, since fetch-all is
// meant to stream the whole thing quickly, not support incremental
// browsing).
const allDataBlockSize = 10000

// runNativeQueryAllData mirrors thread_query's `elif v_mode==2 or
// v_all_data:` branch — fetches the rest of the result set in
// allDataBlockSize-row chunks, delivering each intermediate chunk via
// Django's queue as it goes (mirroring Python's repeated queue_response
// calls inside its own loop) and a final chunk with v_last_block=true.
//
// Critically, this continues the same queryCursors entry mode 0 (or a
// prior mode 1) already opened for this tab, exactly like mode 1's
// continueCursor — it must NOT re-run the query from scratch. Re-running
// would both re-execute any side-effecting statement a second time and
// hand back rows already delivered to (and rendered by) the frontend,
// which appends fetched rows onto what's already in the grid rather than
// replacing it — so a fresh full result set would show every row already
// on screen twice. If no cursor is open for this tab (it already ran to
// exhaustion and was closed by an earlier request), every row has already
// reached the frontend, so this reports an empty last block rather than
// re-fetching anything.
//
// Mid-stream cancellation (Python's StoppableThread.cancel flag, settable
// via requestTypeCancelThread) works here the same way it does for mode 0/1:
// requestTypeCancelThread calls closeCursor, which cancels the cursor's
// context before it ever tries to lock c.mu. That interrupts whichever
// rows.Next() call this loop is currently blocked in — via continueCursor's
// held lock — rather than racing this goroutine's own use of the cursor by
// closing rows out from under it directly.
func runNativeQueryAllData(upstream *url.URL, cookie, clientID string, q queryRequestData, contextCode int) {
	start := time.Now()

	emptyLastBlock := func() {
		queueNativeResponse(cookie, map[string]any{
			"v_code":         responseQueryResult,
			"v_context_code": contextCode,
			"v_error":        false,
			"v_data": map[string]any{
				"v_col_names":      []string{},
				"v_col_types":      []string{},
				"v_data":           [][]string{},
				"v_last_block":     true,
				"v_duration":       formatDuration(time.Since(start)),
				"v_notices":        "",
				"v_notices_length": 0,
				"v_inserted_id":    nil,
				"v_status":         nil,
				"v_con_status":     1,
				"v_chunks":         true,
			},
		})
	}

	first := true
	for {
		cursor, ok := continueCursor(clientID, q.VTabID)
		if !ok {
			// No cursor for this tab. On the first iteration that means
			// it already ran to exhaustion (and was closed) via an
			// earlier mode-0/mode-1 request, so every row has already
			// reached the frontend. Later in the loop it means the
			// cursor was closed out from under us mid-stream (e.g. the
			// tab was closed while this fetch was in flight).
			if first {
				emptyLastBlock()
			} else {
				queueQueryError(upstream, cookie, contextCode, fmt.Errorf("query cancelled"))
			}
			return
		}
		first = false
		cols := cursor.cols
		colTypes := cursor.colTypes

		block, lastBlock, err := cursor.fetchBlockLocked(allDataBlockSize)
		cursor.mu.Unlock()
		if err != nil {
			closeCursor(clientID, q.VTabID)
			queueQueryError(upstream, cookie, contextCode, err)
			return
		}

		queueNativeResponse(cookie, map[string]any{
			"v_code":         responseQueryResult,
			"v_context_code": contextCode,
			"v_error":        false,
			"v_data": map[string]any{
				"v_col_names":      cols,
				"v_col_types":      colTypes,
				"v_data":           block,
				"v_last_block":     lastBlock,
				"v_duration":       formatDuration(time.Since(start)),
				"v_notices":        "",
				"v_notices_length": 0,
				"v_inserted_id":    nil,
				"v_status":         nil,
				"v_con_status":     1,
				"v_chunks":         true,
			},
		})

		if lastBlock {
			// The frontend hides its fetch-more/fetch-all buttons for a
			// mode-2 response (see query.js), so no later mode-1 request
			// will come to resume from here. Only fully close the cursor
			// (including its transaction) when autocommit is on — with
			// autocommit off, the open transaction still needs to survive
			// for a later COMMIT/ROLLBACK (mode 3/4).
			if cursor.autocommit {
				closeCursor(clientID, q.VTabID)
			} else {
				cursor.mu.Lock()
				if cursor.rows != nil {
					cursor.rows.Close()
					cursor.rows = nil
				}
				cursor.mu.Unlock()
			}
			return
		}
	}
}

// handleCommitOrRollback mirrors thread_query's mode 3/4 branch — commits
// or rolls back whatever transaction a prior mode-0 request opened for
// this tab. Returns false if there's no Go-held cursor for this tab at
// all, telling the caller to fall back to Django instead.
func handleCommitOrRollback(upstream *url.URL, cookie, clientID string, q queryRequestData, contextCode int) bool {
	var found bool
	var err error
	if q.VMode == 3 {
		found, err = commitCursor(clientID, q.VTabID)
	} else {
		found, err = rollbackCursor(clientID, q.VTabID)
	}
	if !found {
		return false
	}
	if err != nil {
		queueQueryError(upstream, cookie, contextCode, err)
		return true
	}

	queueNativeResponse(cookie, map[string]any{
		"v_code":         responseQueryResult,
		"v_context_code": contextCode,
		"v_error":        false,
		"v_data": map[string]any{
			"v_col_names":      nil,
			"v_data":           [][]string{},
			"v_last_block":     true,
			"v_duration":       "",
			"v_notices":        "",
			"v_notices_length": 0,
			"v_inserted_id":    nil,
			"v_status":         nil,
			"v_con_status":     1,
			"v_chunks":         false,
		},
	})
	return true
}

// queueQueryError reports a failed query/cursor operation back to the
// frontend. A Postgres auth failure (SQLSTATE 28P01) is reported as
// responsePasswordRequired instead of the generic responseMessageException
// so it lands on the same "type the password again" modal the frontend
// already has wired up for it (see passwords.js's showPasswordPrompt) —
// previously nothing in this Go port ever sent that code, so every auth
// failure dead-ended in a plain error alert with no way to retry.
func queueQueryError(upstream *url.URL, cookie string, contextCode int, err error) {
	code := responseMessageException
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == pgAuthFailedSQLState {
		code = responsePasswordRequired
	}
	queueNativeResponse(cookie, map[string]any{
		"v_code":         code,
		"v_context_code": contextCode,
		"v_error":        true,
		"v_data":         err.Error(),
	})
}

// deleteTabRow mirrors polling.py's create_request CloseTab branch's Tab
// row delete — best-effort (errors are logged, not surfaced: Python's own
// version silently swallows any failure, including a missing/already-
// deleted row, via its own try/except around the whole CloseTab loop).
func deleteTabRow(upstream *url.URL, cookie string, tabDBID int64) {
	who, err := resolveIdentity(upstream, cookie)
	if err != nil || !who.Authenticated {
		return
	}
	db, err := openAppDB(upstream)
	if err != nil {
		log.Printf("deleteTabRow: open appdb: %v", err)
		return
	}
	defer db.Close()
	if err := deleteTab(db, int64(who.UserID), tabDBID); err != nil {
		log.Printf("deleteTabRow: %v", err)
	}
}

// handleClearClient mirrors polling.py's clear_client — releases this
// process's own per-client state (cursors, console/terminal sessions, and
// the native long-polling queue, see native_polling.go) for a page
// unloading/closing. Fully native: Django's own clear_client_object only
// ever mattered for request types that are all confirmed dead now (see
// handleCreateRequest's comment), so there's nothing left to forward to.
func handleClearClient() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if clientID := nativeSessionCookieValue(r); clientID != "" {
			closeCursorsForClient(clientID)
			closeConsoleSessionsForClient(clientID)
			closeTerminalSessionsForClient(clientID)
			closeNotifySessionsForClient(clientID)
			removePollingClient(clientID)
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte("{}"))
	}
}

// goRecover runs fn on its own goroutine, turning a panic into a log line
// instead of a crash: an unrecovered panic in any goroutine terminates the
// whole process — every user's sessions and tabs with it — and these
// workers all process request-supplied data.
func goRecover(fn func()) {
	go func() {
		defer func() {
			if r := recover(); r != nil {
				log.Printf("long-polling worker panic: %v\n%s", r, debug.Stack())
			}
		}()
		fn()
	}()
}

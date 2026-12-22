// @ts-check
/*
This file is part of OmniDB.
OmniDB is open-source software, distributed "AS IS" under the MIT license in the hope that it will be useful.

The MIT License (MIT)

Portions Copyright (c) 2015-2026, The OmniDB Team
Portions Copyright (c) 2017-2026, 2ndQuadrant Limited
Portions Copyright (c) 2025-2026, Zbyněk Vanžura

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

/// <summary>
/// Query state
/// </summary>

import { applyQueryParams, findQueryParams, promptQueryParams } from "./query_params.js";
import { makeRowFilter } from "./grid_filter.js";
import { columnStats, formatRows, guessSourceTable, recordViewHtml } from "./grid_copy_as.js";
import { editCellData } from "./header_actions.js";
import { SetAcked, createRequest, removeContext } from "./long_polling.js";
import { showAlert, showConfirm } from "./notification_control.js";
import { whiteRenderer } from "./renderers.js";
import { uiCopyTextToClipboard } from "./workspace.js";
import { t, tn } from "./i18n.js";

// Declared here because these were implicit globals: assigned without
// `var` anywhere in this file, so they leaked onto `window` and were
// shared with every other file in the bundle. They are scratch values
// used and re-read inside a single function each, so a file-level
// declaration keeps the behaviour identical while taking them off the
// global object -- which is what still forces the bundle out of strict
// mode.
var v_new_data;

export var v_queryState = {
	Idle: 0,
	Executing: 1,
	Ready: 2,
};

/// <summary>
/// Transaction codes of client requests.
/// </summary>
export var v_queryRequestCodes = {
	Login: 0,
	Query: 1,
	Execute: 2,
	Script: 3,
	QueryEditData: 4,
	SaveEditData: 5,
	CancelThread: 6,
	CloseTab: 8,
	// 9 was AdvancedObjectSearch. The feature is gone (see the note in
	// go-server/longpolling.go); the number is left unused rather than reassigned
	// so the two sides keep matching.
	Console: 10,
	Terminal: 11,
	Ping: 12,
	// 12 (Ping) and 13 (Pong, below) are dead values the Go backend never
	// sends or accepts -- the new codes below deliberately skip past both
	// rather than reusing a number that still exists in this enum.
	NotifyListen: 13,
};

/// <summary>
/// Transaction codes of server responses.
/// </summary>
export var v_queryResponseCodes = {
	LoginResult: 0,
	QueryResult: 1,
	QueryEditDataResult: 2,
	SaveEditDataResult: 3,
	SessionMissing: 4,
	PasswordRequired: 5,
	QueryAck: 6,
	MessageException: 7,
	RemoveContext: 9,
	// 10 was AdvancedObjectSearchResult — see the request codes above.
	ConsoleResult: 11,
	TerminalResult: 12,
	Pong: 13,
	NotifyResult: 14,
};

export function escapeHtml(p_str) {
	var v_div = document.createElement("div");
	v_div.appendChild(document.createTextNode(String(p_str)));
	return v_div.innerHTML;
}

// escapeHtml above goes through a text node, which escapes & < > but leaves
// both quote characters alone — correct for text content, wrong for an
// attribute value, where an unescaped quote ends the attribute and everything
// after it is parsed as more attributes. Use this whenever a value is going
// between quotes in a string of markup.
export function escapeHtmlAttribute(p_str) {
	return String(p_str)
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

//Adding padLeft function to Number
Number.prototype.padLeft = function (base, chr) {
	var len = String(base || 10).length - String(this).length + 1;
	return len > 0 ? new Array(len).join(chr || "0") + this : String(this);
};

export function cancelSQL(p_tab_tag) {
	var v_tab_tag;
	if (p_tab_tag) v_tab_tag = p_tab_tag;
	else v_tab_tag = v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag;

	//sendWebSocketMessage(v_queryWebSocket, v_queryRequestCodes.CancelThread, v_tab_tag.tab_id, false);
	createRequest(v_queryRequestCodes.CancelThread, v_tab_tag.tab_id);

	cancelSQLTab();
}

export function cancelSQLTab(p_tab_tag) {
	var v_tab_tag;
	if (p_tab_tag) v_tab_tag = p_tab_tag;
	else v_tab_tag = v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag;

	if (v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.editor) {
		v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.editor.setReadOnly(false);
	}

	v_tab_tag.state = v_queryState.Idle;
	v_tab_tag.tab_loading_span.style.display = "none";
	v_tab_tag.tab_check_span.style.display = "none";
	v_tab_tag.bt_cancel.style.display = "none";
	v_tab_tag.query_info.innerHTML = t("common.canceled");
	setTabStatus(v_tab_tag, 0);

	removeContext(v_tab_tag.context.v_context_code);

	SetAcked(v_tab_tag.context);
}

export function getQueryEditorValue() {
	var v_selected_text = v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.editor.getSelectedText();

	if (v_selected_text != "") return v_selected_text;
	else return v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.editor.getValue();
}

/// <summary>
/// Finds the SQL statement the cursor is sitting in, splitting the editor's
/// full text on top-level semicolons. Quoted strings and comments are
/// tracked so a `;` inside them isn't mistaken for a statement boundary, but
/// this is still a lexer, not a real SQL parser -- same tradeoff as
/// destructiveSQLWarning above.
/// </summary>
export function getStatementAtCursor() {
	var v_editor = v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.editor;
	var v_text = v_editor.getValue();
	var v_pos = v_editor.getCursorPosition();

	var v_lines = v_text.split("\n");
	var v_cursor_index = v_pos.column;
	for (var v_row = 0; v_row < v_pos.row; v_row++) v_cursor_index += v_lines[v_row].length + 1;

	var v_bounds = [];
	var v_start = 0;
	var v_state = "normal";
	for (var i = 0; i < v_text.length; i++) {
		var v_char = v_text[i];
		var v_next = v_text[i + 1];
		if (v_state == "normal") {
			if (v_char == "'") v_state = "single";
			else if (v_char == '"') v_state = "double";
			else if (v_char == "-" && v_next == "-") v_state = "line_comment";
			else if (v_char == "/" && v_next == "*") v_state = "block_comment";
			else if (v_char == ";") {
				v_bounds.push([v_start, i + 1]);
				v_start = i + 1;
			}
		} else if (v_state == "single") {
			if (v_char == "'") v_state = "normal";
		} else if (v_state == "double") {
			if (v_char == '"') v_state = "normal";
		} else if (v_state == "line_comment") {
			if (v_char == "\n") v_state = "normal";
		} else if (v_state == "block_comment") {
			if (v_char == "*" && v_next == "/") {
				v_state = "normal";
				i++;
			}
		}
	}
	v_bounds.push([v_start, v_text.length]);

	// The cursor may sit in a blank gap between statements (e.g. an empty
	// line right after a `;`) -- scan forward for the next non-empty
	// statement, then backward, so there's always something to run.
	// Consecutive bounds share an endpoint (bounds[k][1] === bounds[k+1][0],
	// both being "right after the `;`"), so a cursor sitting exactly there
	// must prefer the *next* statement, not tie-break onto the one that just
	// ended -- hence strictly less-than rather than <=.
	var v_index = v_bounds.findIndex(function (b) {
		return v_cursor_index < b[1];
	});
	if (v_index < 0) v_index = v_bounds.length - 1;

	// Stripping the trailing `;` before the blank check matters for an empty
	// statement between two consecutive semicolons (e.g. "A;;B;") -- that
	// bound's raw text is just ";", which trim() alone doesn't reduce to "",
	// so without stripping first it would look non-blank and get returned
	// as an empty statement instead of the loop moving on to the real one.
	for (var f = v_index; f < v_bounds.length; f++) {
		var v_stmt = v_text
			.substring(v_bounds[f][0], v_bounds[f][1])
			.trim()
			.replace(/;\s*$/, "");
		if (v_stmt != "") return v_stmt;
	}
	for (var b = v_index - 1; b >= 0; b--) {
		var v_stmt2 = v_text
			.substring(v_bounds[b][0], v_bounds[b][1])
			.trim()
			.replace(/;\s*$/, "");
		if (v_stmt2 != "") return v_stmt2;
	}
	return "";
}

/// <summary>
/// Best-effort check for the classic "forgot the WHERE clause" mistake (or
/// an always-destructive DROP/TRUNCATE), so querySQL can warn before running
/// it instead of after. Comment-stripping mirrors the Go backend's
/// isReadOnlyQuery (custom_monitor_query.go) — deliberately simple, since
/// this is a safety net against an honest mistake, not a security boundary:
/// a missed edge case just means no warning, never a blocked query.
/// </summary>
export function destructiveSQLWarning(p_sql) {
	var v_stripped = p_sql;
	for (;;) {
		v_stripped = v_stripped.replace(/^[\s\r\n]+/, "");
		if (v_stripped.indexOf("--") === 0) {
			var v_newline = v_stripped.indexOf("\n");
			if (v_newline < 0) {
				v_stripped = "";
				break;
			}
			v_stripped = v_stripped.substring(v_newline + 1);
			continue;
		}
		if (v_stripped.indexOf("/*") === 0) {
			var v_end = v_stripped.indexOf("*/");
			if (v_end < 0) {
				v_stripped = "";
				break;
			}
			v_stripped = v_stripped.substring(v_end + 2);
			continue;
		}
		break;
	}

	var v_upper = v_stripped.toUpperCase();
	if (/^(DROP|TRUNCATE)\b/.test(v_upper)) {
		return t("query.destructive_warning");
	}
	if (/^(DELETE|UPDATE)\b/.test(v_upper) && !/\bWHERE\b/.test(v_upper)) {
		return t("query.no_where_clause_warning");
	}
	return null;
}

/**
 * @param {Function|null} [p_callback]
 * @param {string|null} [p_cmd_type]
 */
export function querySQL(
	p_mode,
	p_all_data = false,
	p_query = getQueryEditorValue(),
	p_callback = null,
	p_log_query = true,
	p_save_query = v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.editor.getValue(),
	p_cmd_type = null,
	p_clear_data = false,
	p_tab_title = v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.tab_title_span.textContent,
) {
	// Only the actual "Run" action (mode 0) gets the confirmation — modes
	// 1-4 (fetch more/fetch all/commit/rollback) re-invoke querySQL for a
	// statement the user already committed to running, not a fresh decision.
	var v_start = function (p_sql) {
		var v_run = function () {
			executeQuerySQL(p_mode, p_all_data, p_sql, p_callback, p_log_query, p_save_query, p_cmd_type, p_clear_data, p_tab_title);
		};
		var v_warning = p_mode == 0 ? destructiveSQLWarning(p_sql) : null;
		if (v_warning) {
			showConfirm(v_warning, v_run);
		} else {
			v_run();
		}
	};

	// Named parameters (:name) are filled in before anything else, so the
	// destructive-statement check below sees the statement that will really run.
	var v_params = p_mode == 0 ? findQueryParams(p_query, v_connTabControl.selectedTab.tag.selectedDBMS) : [];
	if (v_params.length > 0) {
		promptQueryParams(v_params, function (p_values) {
			v_start(applyQueryParams(p_query, p_values, v_connTabControl.selectedTab.tag.selectedDBMS));
		});
	} else {
		v_start(p_query);
	}
}

/**
 * Applies the text in a query tab's filter box to its result grid and shows how
 * many rows are left. Without a filter the count is hidden.
 * @param {any} p_tab_tag
 */
export function applyResultFilter(p_tab_tag) {
	if (!p_tab_tag.filter_input) return;
	var v_ht = p_tab_tag.ht;
	var v_filter = makeRowFilter(p_tab_tag.filter_input.value);
	if (!v_ht) {
		p_tab_tag.filter_count.textContent = "";
		return;
	}
	var v_shown = v_ht.setRowFilter(v_filter);
	p_tab_tag.filter_count.textContent = v_filter ? t("query.filter_count", { shown: v_shown, total: v_ht.getRowCount() }) : "";
}

export function executeQuerySQL(p_mode, p_all_data, p_query, p_callback, p_log_query, p_save_query, p_cmd_type, p_clear_data, p_tab_title) {
	var v_state = v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.state;

	if (v_state != v_queryState.Idle) {
		showAlert(t("common.tab_activity_in_progress"));
	} else {
		var v_tab_tag = v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag;
		v_tab_tag.tempData = [];
		var v_sql_value = p_query;
		var v_db_index = v_connTabControl.selectedTab.tag.selectedDatabaseIndex;
		var v_tab_loading_span = v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.tab_loading_span;
		var v_tab_close_span = v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.tab_close_span;

		if (v_sql_value.trim() == "") {
			showAlert(t("common.provide_a_string"));
		} else {
			//Change to run mode if database index changed
			if (
				v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.currDatabaseIndex == null ||
				v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.currDatabaseIndex !=
					v_connTabControl.selectedTab.tag.selectedDatabaseIndex
			) {
				p_mode = 0;
				v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.currDatabaseIndex =
					v_connTabControl.selectedTab.tag.selectedDatabaseIndex;
			}

			var v_message_data = {
				v_sql_cmd: v_sql_value,
				v_sql_save: p_save_query,
				v_cmd_type: p_cmd_type,
				v_db_index: v_db_index,
				v_conn_tab_id: v_connTabControl.selectedTab.id,
				v_tab_id: v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.tab_id,
				v_tab_db_id: v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.tab_db_id,
				v_mode: p_mode,
				v_all_data: p_all_data,
				v_log_query: p_log_query,
				v_tab_title: p_tab_title,
				v_autocommit: v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.check_autocommit.checked,
			};

			if (v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.editor) {
				v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.editor.setReadOnly(true);
			}

			v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.state = v_queryState.Executing;

			var start_time = new Date().getTime();

			var d = new Date(),
				dformat =
					[(d.getMonth() + 1).padLeft(), d.getDate().padLeft(), d.getFullYear()].join("/") +
					" " +
					[d.getHours().padLeft(), d.getMinutes().padLeft(), d.getSeconds().padLeft()].join(":");

			v_tab_tag.tab_loading_span.style.display = "";
			v_tab_tag.bt_cancel.style.display = "inline-block";
			v_tab_tag.bt_fetch_more.style.display = "none";
			v_tab_tag.bt_fetch_all.style.display = "none";
			v_tab_tag.bt_commit.style.display = "none";
			v_tab_tag.bt_rollback.style.display = "none";
			v_tab_tag.div_notices.innerHTML = "";
			setTabStatus(v_tab_tag, 2);

			var v_has_selected_text = false;
			if (v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.editor.getSelectedText() != "")
				v_has_selected_text = true;

			var v_context = {
				tab_tag: v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag,
				start_time: new Date().getTime(),
				start_datetime: dformat,
				cmd_type: p_cmd_type,
				database_index: v_connTabControl.selectedTab.tag.selectedDatabaseIndex,
				mode: p_mode,
				has_selected_text: v_has_selected_text,
				callback: p_callback,
				acked: false,
				all_data: p_all_data,
				query: p_query,
				log_query: p_log_query,
				save_query: p_save_query,
				clear_data: p_clear_data,
				tab_title: p_tab_title,
			};
			v_context.tab_tag.context = v_context;

			if ((p_mode == 0 && p_callback == null) || p_clear_data) {
				if (v_context.tab_tag.ht != null) {
					v_context.tab_tag.ht.destroy();
					v_context.tab_tag.ht = null;
				}

				v_context.tab_tag.div_result.innerHTML = "";
			}
			v_context.tab_tag.query_info.innerHTML = t("query.start_time_running", { start: escapeHtml(String(dformat)) });

			//sendWebSocketMessage(v_queryWebSocket, v_queryRequestCodes.Query, v_message_data, false, v_context);
			createRequest(v_queryRequestCodes.Query, v_message_data, v_context);

			/*setTimeout(function() {
				if (!v_context.acked) {
					cancelSQLTab(v_context.tab_tag);
					showAlert(t("query.no_response_from_server"));
				}
			},10000);*/
		}
	}
}

export function checkQueryStatus(p_tab) {
	if (p_tab.tag.state == v_queryState.Ready) {
		querySQLReturnRender(p_tab.tag.data, p_tab.tag.context);
	}
}

export function querySQLReturn(p_data, p_context) {
	//Update tab_db_id if not null in response
	if (p_data.v_data.v_inserted_id) {
		p_context.tab_tag.tab_db_id = p_data.v_data.v_inserted_id;
	}

	if (!p_data.v_error) p_data.v_data.v_data = p_context.tab_tag.tempData;

	p_context.tab_tag.tempData = [];

	//If query wasn't canceled already
	if (p_context.tab_tag.state != v_queryState.Idle) {
		if (
			p_context.tab_tag.tab_id == p_context.tab_tag.tabControl.selectedTab.id &&
			p_context.tab_tag.connTab.id == p_context.tab_tag.connTab.tag.connTabControl.selectedTab.id
		) {
			querySQLReturnRender(p_data, p_context);
		} else {
			p_context.tab_tag.state = v_queryState.Ready;
			p_context.tab_tag.context = p_context;
			p_context.tab_tag.data = p_data;

			p_context.tab_tag.tab_loading_span.style.display = "none";
			p_context.tab_tag.tab_check_span.style.display = "";
		}
	}
}

export function setTabStatus(p_tab_tag, p_con_status) {
	if (p_con_status == 0) {
		p_tab_tag.query_tab_status_text.innerHTML = t("query.status_not_connected");
		p_tab_tag.query_tab_status.className = "fas fa-dot-circle tab-status tab-status-closed";
		p_tab_tag.query_tab_status.title = t("query.status_not_connected");
		p_tab_tag.query_tab_status.innerHTML = "";
	} else if (p_con_status == 1) {
		p_tab_tag.query_tab_status_text.innerHTML = t("query.status_idle");
		p_tab_tag.query_tab_status.className = "fas fa-dot-circle tab-status tab-status-idle position-relative";
		p_tab_tag.query_tab_status.title = t("query.status_idle");
		p_tab_tag.query_tab_status.innerHTML =
			'<div style="position: absolute; width: 12px; height: 12px; overflow: visible; left: 0px; top: 0px; display: block;">' +
			'<span class="omnis__circle-waves omnis__circle-waves--idle">' +
			"<span></span>" +
			"<span></span>" +
			"<span></span>" +
			"<span></span>" +
			"</span>" +
			"</div>";
	} else if (p_con_status == 2) {
		p_tab_tag.query_tab_status_text.innerHTML = t("query.status_running");
		p_tab_tag.query_tab_status.className = "fas fa-dot-circle tab-status tab-status-running position-relative";
		p_tab_tag.query_tab_status.title = t("query.status_running");
		p_tab_tag.query_tab_status.innerHTML =
			'<div style="position: absolute; width: 12px; height: 12px; overflow: visible; left: 0px; top: 0px; display: block;">' +
			'<span class="omnis__circle-waves omnis__circle-waves--running">' +
			"<span></span>" +
			"<span></span>" +
			"<span></span>" +
			"<span></span>" +
			"</span>" +
			"</div>";
	} else if (p_con_status == 3) {
		p_tab_tag.query_tab_status_text.innerHTML = t("query.status_idle_in_transaction");
		p_tab_tag.query_tab_status.className = "fas fa-dot-circle tab-status tab-status-idle_in_transaction";
		p_tab_tag.query_tab_status.title = t("query.status_idle_in_transaction");
		p_tab_tag.query_tab_status.innerHTML = "";
	} else if (p_con_status == 4) {
		p_tab_tag.query_tab_status_text.innerHTML = t("query.status_idle_in_transaction_aborted");
		p_tab_tag.query_tab_status.className = "fas fa-dot-circle tab-status tab-status-idle_in_transaction_aborted";
		p_tab_tag.query_tab_status.title = t("query.status_idle_in_transaction_aborted");
		p_tab_tag.query_tab_status.innerHTML = "";
	}
}

export function querySQLReturnRender(p_message, p_context) {
	p_context.tab_tag.state = v_queryState.Idle;
	p_context.tab_tag.context = null;
	p_context.tab_tag.data = null;

	if (p_context.tab_tag.editor) {
		p_context.tab_tag.editor.setReadOnly(false);
	}

	var v_div_result = p_context.tab_tag.div_result;
	var v_query_info = p_context.tab_tag.query_info;

	var v_data = p_message.v_data;

	//Show commit/rollback buttons if transaction is open
	if (v_data.v_con_status == 3 || v_data.v_con_status == 4) {
		p_context.tab_tag.bt_commit.style.display = "";
		p_context.tab_tag.bt_rollback.style.display = "";
	} else {
		p_context.tab_tag.bt_commit.style.display = "none";
		p_context.tab_tag.bt_rollback.style.display = "none";
	}

	setTabStatus(p_context.tab_tag, p_message.v_data.v_con_status);

	if (p_context.callback != null) {
		if (p_message.v_error) {
			v_div_result.innerHTML = '<div class="error_text">' + escapeHtml(p_message.v_data.message) + "</div>";
			v_query_info.innerHTML =
				"<b>" + t("common.start_time") + "</b>: " +
				escapeHtml(String(p_context.start_datetime)) +
				" <b>" + t("common.duration") + "</b>: " +
				escapeHtml(String(p_message.v_data.v_duration));
		} else {
			v_query_info.innerHTML =
				"<b>" + t("common.start_time") + "</b>: " +
				escapeHtml(String(p_context.start_datetime)) +
				" <b>" + t("common.duration") + "</b>: " +
				escapeHtml(String(p_message.v_data.v_duration));
			p_context.callback(p_message);
		}
	} else {
		p_context.tab_tag.selectDataTabFunc();

		if (p_context.tab_tag.div_count_notices) {
			p_context.tab_tag.div_count_notices.style.display = "none";
		}

		if (v_data.v_notices_length > 0) {
			if (p_context.tab_tag.div_count_notices) {
				p_context.tab_tag.div_count_notices.innerHTML = v_data.v_notices_length;
				p_context.tab_tag.div_count_notices.style.display = "inline-block";
				p_context.tab_tag.div_notices.textContent = v_data.v_notices;
			}
		}

		if (p_message.v_error) {
			v_div_result.innerHTML = '<div class="error_text">' + escapeHtml(p_message.v_data.message) + "</div>";
			v_query_info.innerHTML =
				"<b>" + t("common.start_time") + "</b>: " +
				escapeHtml(String(p_context.start_datetime)) +
				" <b>" + t("common.duration") + "</b>: " +
				escapeHtml(String(p_message.v_data.v_duration));
			if (p_message.v_data.position != null) {
				if (v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.editor && !p_context.has_selected_text) {
					v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.editor.gotoLine(
						p_message.v_data.position.row,
						p_message.v_data.position.col,
					);
					v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.editor.textInput.focus();
				}
			}
		} else {
			//Script
			if (p_context.sel_value == 0) {
				v_query_info.innerHTML =
					"<b>" + t("common.start_time") + "</b>: " +
					escapeHtml(String(p_context.start_datetime)) +
					" <b>" + t("common.duration") + "</b>: " +
					escapeHtml(String(p_message.v_data.v_duration));

				v_div_result.innerHTML = '<div class="query_info">' + escapeHtml(p_message.v_data.v_data) + "</div>";
			}
			//Query
			else {
				//Show fetch buttons if data has 50 rows
				if (v_data.v_data.length >= 50 && p_context.mode != 2) {
					if (p_context.tab_tag.bt_fetch_more) {
						p_context.tab_tag.bt_fetch_more.style.display = "";
					}

					if (p_context.tab_tag.bt_fetch_all) {
						p_context.tab_tag.bt_fetch_all.style.display = "";
					}
				} else {
					if (p_context.tab_tag.bt_fetch_more) {
						p_context.tab_tag.bt_fetch_more.style.display = "none";
					}

					if (p_context.tab_tag.bt_fetch_all) {
						p_context.tab_tag.bt_fetch_all.style.display = "none";
					}
				}

				if (p_context.mode == 0) {
					v_div_result.innerHTML = "";

					window.scrollTo(0, 0);
					if (v_data.v_data.length == 0 && v_data.v_col_names.length == 0) {
						v_query_info.innerHTML =
							"<b>" + t("common.start_time") + "</b>: " +
							escapeHtml(String(p_context.start_datetime)) +
							" <b>" + t("common.duration") + "</b>: " +
							escapeHtml(String(p_message.v_data.v_duration));
						if (typeof p_message.v_data.v_status == "string")
							v_div_result.innerHTML = '<div class="query_info">' + escapeHtml(p_message.v_data.v_status) + "</div>";
						else v_div_result.innerHTML = '<div class="query_info">' + t("query.done") + '</div>';
					} else {
						v_query_info.innerHTML =
							"<span class='omnidb__query-info__value' style='font-weight: 900;'>" +
							v_data.v_data.length +
							"</span><span> " + tn("query.rows_word", v_data.v_data.length) + "</span><span> " + t("query.in_word") + " </span><span class='omnidb__query-info__value' style='font-weight: 600;'>" +
							escapeHtml(String(p_message.v_data.v_duration)) +
							"</span>" +
							"<br/><span>" + t("common.start_time") + "</span>: <span class='omnidb__query-info__value' style='font-weight: 600;'>" +
							escapeHtml(String(p_context.start_datetime)) +
							"</span>";

						var columnProperties = [];

						for (var i = 0; i < v_data.v_col_names.length; i++) {
							/** @type {any} */
							var col = {};

							col.readOnly = true;

							col.title = v_data.v_col_names[i];

							if (i === 0) {
								col.pinned = 'left';
							}

							var colType = v_data.v_col_types && v_data.v_col_types[i] ? v_data.v_col_types[i] : null;
							if (colType) {
								col.tooltip = v_data.v_col_names[i] + " [" + colType + "]";

								var typeUpper = String(colType).toUpperCase();
								if (/^(INT2|INT4|INT8|SMALLINT|INTEGER|BIGINT|TINYINT|MEDIUMINT|OID|INT|NUMERIC|DECIMAL|DEC|REAL|FLOAT|FLOAT4|FLOAT8|DOUBLE|MONEY|NUMBER|BINARY_FLOAT|BINARY_DOUBLE)$/.test(typeUpper)) {
									col.align = "right";
								} else if (/^(BOOL|BOOLEAN|BIT)$/.test(typeUpper)) {
									col.align = "center";
								} else if (/^(CHAR|BPCHAR)$/.test(typeUpper)) {
									col.align = "center";
								}
							} else {
								col.tooltip = v_data.v_col_names[i];
							}

							columnProperties.push(col);
						}

						var container = v_div_result;
						p_context.tab_tag.result_columns = v_data.v_col_names;
						p_context.tab_tag.result_types = v_data.v_col_types || null;
						if (p_context.tab_tag.filter_input) {
							p_context.tab_tag.filter_input.value = "";
							p_context.tab_tag.filter_count.textContent = "";
						}
						p_context.tab_tag.ht = new Handsontable(container, {
							licenseKey: "non-commercial-and-evaluation",
							data: v_data.v_data,
							columns: columnProperties,
							colHeaders: true,
							rowHeaders: true,
							// stretchH: 'last',
							autoRowSize: false,
							//copyRowsLimit : 1000000000,
							//copyColsLimit : 1000000000,
							copyPaste: { pasteMode: "", rowsLimit: 1000000000, columnsLimit: 1000000000 },
							manualColumnResize: true,
							// modifyColWidth: function(width, col){
							//   if(width > 300){
							//     return 280
							//   }
							// },
							fillHandle: false,
							contextMenu: {
								callback: function (key, options) {
									if (key === "view_data") {
										editCellData(
											this,
											options[0].start.row,
											options[0].start.col,
											this.getDataAtCell(options[0].start.row, options[0].start.col),
											false,
											v_data.v_col_types ? v_data.v_col_types[options[0].start.col] : null,
										);
									} else if (key === "copy") {
										var v_start_row = Math.min(options[0].start.row, options[0].end.row);
										var v_end_row = Math.max(options[0].start.row, options[0].end.row);
										var v_start_col = Math.min(options[0].start.col, options[0].end.col);
										var v_end_col = Math.max(options[0].start.col, options[0].end.col);
										var v_ht = this;
										var v_lines = [];
										for (var v_row = v_start_row; v_row <= v_end_row; v_row++) {
											var v_cells = [];
											for (var v_col = v_start_col; v_col <= v_end_col; v_col++) {
												var v_cell_value = v_ht.getDataAtCell(v_row, v_col);
												v_cells.push(v_cell_value == null ? "" : String(v_cell_value));
											}
											v_lines.push(v_cells.join("\t"));
										}
										uiCopyTextToClipboard(v_lines.join("\n"));
									} else if (key.indexOf("copy_") === 0) {
										uiCopyTextToClipboard(
											formatRows(
												/** @type {import("./grid_copy_as.js").CopyFormat} */ (key.substring(5)),
												v_data.v_col_names,
												[this.getDataAtRow(options[0].start.row)],
												v_data.v_col_types || null,
												guessSourceTable(p_context.query),
												p_context.tab_tag.connTab.tag.selectedDBMS,
											),
										);
									} else if (key === "record_view") {
										showAlert(
											recordViewHtml(v_data.v_col_names, v_data.v_col_types || null, this.getDataAtRow(options[0].start.row), "NULL"),
											null,
											true,
											true,
										);
									} else if (key === "column_stats") {
										var v_stats = columnStats(this.getVisibleData(), options[0].start.col);
										var v_stats_lines = [
											v_data.v_col_names[options[0].start.col],
											t("query.column_stats_counts", { count: v_stats.count, nulls: v_stats.nulls, distinct: v_stats.distinct }),
										];
										if (v_stats.numeric) {
											v_stats_lines.push(
												t("query.column_stats_numeric", { numeric: v_stats.numeric }),
												"SUM: " + v_stats.sum + ", AVG: " + v_stats.avg + ", MIN: " + v_stats.min + ", MAX: " + v_stats.max,
											);
										}
										showAlert(v_stats_lines.join("\n"));
									}
								},
								items: {
									copy: {
										name: '<div style=\"position: absolute;\"><i class=\"fas fa-copy cm-all\" style=\"vertical-align: middle;\"></i></div><div style=\"padding-left: 30px;\">' + t("common.copy") + '</div>',
									},
									copy_insert: {
										name: '<div style=\"position: absolute;\"><i class=\"fas fa-copy cm-all\" style=\"vertical-align: middle;\"></i></div><div style=\"padding-left: 30px;\">' + t("query.copy_insert") + '</div>',
									},
									copy_json: {
										name: '<div style=\"position: absolute;\"><i class=\"fas fa-copy cm-all\" style=\"vertical-align: middle;\"></i></div><div style=\"padding-left: 30px;\">' + t("query.copy_json") + '</div>',
									},
									copy_markdown: {
										name: '<div style=\"position: absolute;\"><i class=\"fas fa-copy cm-all\" style=\"vertical-align: middle;\"></i></div><div style=\"padding-left: 30px;\">' + t("query.copy_markdown") + '</div>',
									},
									copy_csv: {
										name: '<div style=\"position: absolute;\"><i class=\"fas fa-copy cm-all\" style=\"vertical-align: middle;\"></i></div><div style=\"padding-left: 30px;\">' + t("query.copy_csv") + '</div>',
									},
									record_view: {
										name: '<div style=\"position: absolute;\"><i class=\"fas fa-list-alt cm-all\" style=\"vertical-align: middle;\"></i></div><div style=\"padding-left: 30px;\">' + t("query.record_view") + '</div>',
									},
									column_stats: {
										name: '<div style=\"position: absolute;\"><i class=\"fas fa-chart-bar cm-all\" style=\"vertical-align: middle;\"></i></div><div style=\"padding-left: 30px;\">' + t("query.column_stats") + '</div>',
									},
									view_data: {
										name: '<div style=\"position: absolute;\"><i class=\"fas fa-edit cm-all\" style=\"vertical-align: middle;\"></i></div><div style=\"padding-left: 30px;\">' + t("common.view_content") + '</div>',
									},
								},
							},
							cells: function (row, col, prop) {
								var cellProperties = {};
								cellProperties.renderer = whiteRenderer;
								return cellProperties;
							},
						});
					}
				}
				//Adding fetched data
				else if (p_context.mode == 1 || p_context.mode == 2) {
					v_new_data = p_context.tab_tag.ht.getSourceData();
					v_query_info.innerHTML =
						"<span class='omnidb__query-info__value' style='font-weight: 900;'>" +
						(v_new_data.length + v_data.v_data.length) +
						"</span><span> " + tn("query.rows_word", v_new_data.length + v_data.v_data.length) + "</span><span> " + t("query.in_word") + " </span><span class='omnidb__query-info__value' style='font-weight: 600;'>" +
						escapeHtml(String(p_message.v_data.v_duration)) +
						"</span>" +
						"<br/><span>" + t("common.start_time") + "</span>: <span class='omnidb__query-info__value' style='font-weight: 600;'>" +
						escapeHtml(String(p_context.start_datetime)) +
						"</span>";
					for (var i = 0; i < v_data.v_data.length; i++) {
						v_new_data.push(v_data.v_data[i]);
					}
					p_context.tab_tag.ht.loadData(v_new_data);
					applyResultFilter(p_context.tab_tag);
					var v_scroll_el = p_context.tab_tag.ht.getGridDiv();
					v_scroll_el.scrollTop = v_scroll_el.scrollHeight;
				}
				//COMMIT or ROLLBACK
				else {
					if (p_context.tab_tag.ht != null)
						v_query_info.innerHTML =
							"<b>" + t("common.start_time") + "</b>: " +
							escapeHtml(String(p_context.start_datetime)) +
							" <b>" + t("common.duration") + "</b>: " +
							escapeHtml(String(p_message.v_data.v_duration)) +
							"<br/>" + t("common.status") + ": " +
							escapeHtml(p_message.v_data.v_status);
					else {
						v_query_info.innerHTML =
							"<b>" + t("common.start_time") + "</b>: " +
							escapeHtml(String(p_context.start_datetime)) +
							" <b>" + t("common.duration") + "</b>: " +
							escapeHtml(String(p_message.v_data.v_duration));
						v_div_result.innerHTML = '<div class="query_info">' + escapeHtml(p_message.v_data.v_status) + "</div>";
					}
				}
			}
		}
	}

	p_context.tab_tag.tab_loading_span.style.display = "none";
	p_context.tab_tag.tab_check_span.style.display = "none";
	p_context.tab_tag.bt_cancel.style.display = "none";
}

export function queryError(p_message, p_context) {
	var v_tab_tag = p_context.tab_tag;

	v_tab_tag.state = v_queryState.Idle;
	v_tab_tag.context = null;
	v_tab_tag.data = null;

	if (v_tab_tag.editor) {
		v_tab_tag.editor.setReadOnly(false);
	}

	v_tab_tag.bt_commit.style.display = "none";
	v_tab_tag.bt_rollback.style.display = "none";

	setTabStatus(v_tab_tag, 1);

	v_tab_tag.div_notices.innerHTML = '<div class="error_text">' + escapeHtml(p_message.v_data) + "</div>";
	if (v_tab_tag.div_count_notices) {
		v_tab_tag.div_count_notices.innerHTML = 1;
		v_tab_tag.div_count_notices.style.display = "inline-block";
	}
	v_tab_tag.selectMessageTabFunc();

	v_tab_tag.query_info.innerHTML =
		t("query.start_time_error", { start: escapeHtml(String(p_context.start_datetime)) });

	v_tab_tag.tab_loading_span.style.display = "none";
	v_tab_tag.tab_check_span.style.display = "none";
	v_tab_tag.bt_cancel.style.display = "none";
}

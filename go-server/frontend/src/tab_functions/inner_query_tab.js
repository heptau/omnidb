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

import { openCompareDialog } from "../compare_dialog.js";
import { openSchedulesDialog } from "../schedules_dialog.js";
import { installEditorRename, renameMenuEntry } from "../editor_rename.js";
import { installEditorNavigation, navigationMenuEntries } from "../editor_navigation.js";
import { installEditorInspections } from "../editor_inspections.js";
import { installScriptRestore } from "../script_restore.js";
import { showResultChart } from "../result_chart.js";
import { installEditorHistory } from "../editor_history.js";
import { autocomplete_keydown, autocomplete_start, autocomplete_update_editor_cursor } from "../autocomplete.js";
import { closeCommandHistory, showCommandList } from "../command_history.js";
import { beforeCloseTab } from "../create_tab_functions.js";
import { installEditorFolding } from "../editor_folding.js";
import { customMenu } from "../custom_menu.js";
import { showAlert } from "../notification_control.js";
import { t } from "../i18n.js";
import { applyResultFilter, cancelSQL, checkQueryStatus, escapeHtml, escapeHtmlAttribute, getStatementAtCursor, querySQL } from "../query.js";
import { createTabControl } from "../tabs.js";
import { getExplain } from "../tree_context_functions/tree_postgresql.js";
import { openExplainOptionsDialog } from "../explain_options.js";
import { buildSnippetContextMenuObjects } from "../tree_context_functions/tree_snippets.js";
import {
	adjustQueryTabObjects,
	indentSQL,
	removeTab,
	renameTab,
	resizeVertical,
	showMenuNewTab,
	toggleExpandToPanelView,
	toggleExplainContext,
	uiCopyTextToClipboard,
} from "../workspace.js";
import { jsonPostHeaders } from "../ajax_control_bridge.js";
import { rememberActiveTab, scheduleTabSave } from "../tab_persistence.js";


export var v_createQueryTabFunction = function (p_table, p_tab_db_id) {
	// Removing last tab of the inner tab list.
	v_connTabControl.selectedTab.tag.tabControl.removeLastTab();

	// Updating inner tab_name.
	var v_name = t("common.query");
	if (p_table) {
		v_name = p_table;
	}
	// p_table is a raw name (a tree node's database object name, a restored
	// tab title) and the tab strip renders p_name as markup — escape it.
	let v_name_html = '<span id="tab_title">' + escapeHtml(v_name) + "</span>";
	let v_status_html =
		'<span id="tab_loading" style="display:none;">' +
		'<i class="tab-icon node-spin"></i>' +
		"</span>" +
		'<i title="" id="tab_check" style="display: none;" class="fas fa-check-circle tab-icon icon-check"></i>';

	// Creating console tab in the inner tab list.
	var v_tab = v_connTabControl.selectedTab.tag.tabControl.createTab({
		p_icon: '<i class="fas fa-database icon-tab-title"></i>',
		p_name: v_name_html,
		p_status: v_status_html,
		p_selectFunction: function () {
			if (this.tag != null) {
				this.tag.resize();
			}
			if (this.tag != null && this.tag.editor != null) {
				this.tag.editor.focus();
				checkQueryStatus(this);
				rememberActiveTab(this.tag);
			}
		},
		p_closeFunction: function (e, p_tab) {
			var v_current_tab = p_tab;
			beforeCloseTab(e, function () {
				removeTab(v_current_tab);
			});
		},
		p_rightClickFunction: function (e) {
			customMenu(
				{
					x: e.clientX + 5,
					y: e.clientY + 5,
				},
				[
					{
						text: t("workspace.rename_tab"),
						icon: "fas cm-all fa-edit",
						action: function () {
							renameTab(v_tab);
						},
					},
				],
				null,
			);
		},
	});

	// Selecting newly created tab.
	v_connTabControl.selectedTab.tag.tabControl.selectTab(v_tab);

	// Adding unique names to spans.
	var v_tab_title_span = /** @type {HTMLElement} */ (document.getElementById("tab_title"));
	v_tab_title_span.id = "tab_title_" + v_tab.id;
	var v_tab_loading_span = /** @type {HTMLElement} */ (document.getElementById("tab_loading"));
	v_tab_loading_span.id = "tab_loading_" + v_tab.id;
	var v_tab_check_span = /** @type {HTMLElement} */ (document.getElementById("tab_check"));
	v_tab_check_span.id = "tab_check_" + v_tab.id;

	// Creating the template for the command_history_modal.
	var command_history_modal =
		"<div class='modal fade' id='modal_command_history_" +
		v_tab.id +
		"' tabindex='-1' role='dialog' aria-hidden='true'>" +
		"<div class='modal-dialog omnidb__modal--fluid' role='document'>" +
		"<div class='modal-content'>" +
		"<div class='modal-header'>" +
		"<h5 class='modal-title'>" +
		escapeHtml(t("query.command_history_title")) +
		"</h5>" +
		"<button id='bt_close_command_history_" +
		v_tab.id +
		"' type='button' class='close' data-dismiss='modal' aria-label='" + escapeHtmlAttribute(t("common.close")) + "'>" +
		"<span aria-hidden='true'>&times;</span>" +
		"</button>" +
		"</div>" +
		"<div class='modal-body'>" +
		"<div id='command_history_div_" +
		v_tab.id +
		"' class='query_command_history'>" +
		"<div id='command_history_header_" +
		v_tab.id +
		"' class='query_command_history_header'></div>" +
		"<div id='command_history_grid_" +
		v_tab.id +
		"' class='query_command_history_grid' style='width: 100%; height: calc(100vh - 16.5rem); overflow: hidden;'></div>" +
		"</div>" +
		"</div>" +
		"</div>" +
		"</div>" +
		"</div>";

	// Creating the template for the inner_query_tab.
	var v_html =
		'<div id="txt_query_' +
		v_tab.id +
		'" style="width: 100%; height: 200px;"></div>' +
		command_history_modal +
		'<div class="row mb-1">' +
		'<div class="tab_actions omnidb__tab-actions col-12">' +
		'<button id="bt_start_' +
		v_tab.id +
		'" class="btn btn-sm omnidb__theme__btn--primary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("editor.run")) + '"><i class="fas fa-play fa-light"></i></button>' +
		'<button id="bt_start_stmt_' +
		v_tab.id +
		'" class="btn btn-sm omnidb__theme__btn--secondary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("editor.run_statement_at_cursor")) + '"><i class="fas fa-play-circle fa-light"></i></button>' +
		'<button id="bt_indent_' +
		v_tab.id +
		'" class="btn btn-sm omnidb__theme__btn--secondary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("editor.indent_sql")) + '"><i class="fas fa-magic fa-light"></i></button>' +
		'<button id="bt_history_' +
		v_tab.id +
		'" class="btn btn-sm omnidb__theme__btn--secondary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("query.command_history_title")) + '"><i class="fas fa-history fa-light"></i></button>' +
		'<button id="bt_compare_' +
		v_tab.id +
		'" class="btn btn-sm omnidb__theme__btn--secondary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("compare.button_title")) + '"><i class="fas fa-exchange-alt fa-light"></i></button>' +
		'<button id="bt_schedules_' +
		v_tab.id +
		'" class="btn btn-sm omnidb__theme__btn--secondary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("schedules.button_title")) + '"><i class="fas fa-calendar-alt fa-light"></i></button>' +
		'<button id="bt_run_script_' +
		v_tab.id +
		'" class="btn btn-sm omnidb__theme__btn--secondary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("script.button_title")) + '"><i class="fas fa-file-import fa-light"></i></button>' +
		'<button id="bt_chart_' +
		v_tab.id +
		'" class="btn btn-sm omnidb__theme__btn--secondary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("chart.button_title")) + '"><i class="fas fa-chart-bar fa-light"></i></button>' +
		'<button id="bt_local_history_' +
		v_tab.id +
		'" class="btn btn-sm omnidb__theme__btn--secondary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("history.button_title")) + '"><i class="fas fa-code-branch fa-light"></i></button>' +
		'<button id="bt_explain_' +
		v_tab.id +
		'" class="dbms_object postgresql_object btn btn-sm omnidb__theme__btn--secondary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("editor.explain")) + '" style="display: none;"><i class="fas fa-search fa-light"></i></button>' +
		'<button id="bt_analyze_' +
		v_tab.id +
		'" class="dbms_object postgresql_object btn btn-sm omnidb__theme__btn--secondary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("editor.explain_analyze")) + '" style="display: none;"><i class="fas fa-search-plus fa-light"></i></button>' +
		'<button id="bt_explain_options_' +
		v_tab.id +
		'" class="dbms_object postgresql_object btn btn-sm omnidb__theme__btn--secondary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("explain_options.button_title")) + '" style="display: none;"><i class="fas fa-sliders-h fa-light"></i></button>' +
		'<div class="dbms_object postgresql_object omnidb__form-check form-check form-check-inline"><input id="check_autocommit_' +
		v_tab.id +
		'" class="form-check-input" type="checkbox" checked="checked"><label class="form-check-label dbms_object postgresql_object custom_checkbox query_info" for="check_autocommit_' +
		v_tab.id +
		'">' + escapeHtml(t("editor.autocommit")) + '</label></div>' +
		'<div class="dbms_object postgresql_object omnidb__tab-status"><i id="query_tab_status_' +
		v_tab.id +
		'" title="' + escapeHtmlAttribute(t("query.status_not_connected")) + '" class="fas fa-dot-circle tab-status tab-status-closed dbms_object postgresql_object omnidb__tab-status__icon"></i><span id="query_tab_status_text_' +
		v_tab.id +
		'" title="' + escapeHtmlAttribute(t("query.status_not_connected")) + '" class="tab-status-text query_info dbms_object postgresql_object ms-1">' + escapeHtml(t("query.status_not_connected")) + '</span></div>' +
		'<button id="bt_commit_' +
		v_tab.id +
		'" class="dbms_object dbms_object_hidden postgresql_object btn btn-sm omnidb__theme__btn--primary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("editor.run")) + '" style="display: none;">' + escapeHtml(t("editor.commit")) + '</button>' +
		'<button id="bt_rollback_' +
		v_tab.id +
		'" class="dbms_object dbms_object_hidden postgresql_object btn btn-sm omnidb__theme__btn--secondary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("editor.run")) + '" style="display: none;">' + escapeHtml(t("editor.rollback")) + '</button>' +
		'<button id="bt_cancel_' +
		v_tab.id +
		'" class="btn btn-sm btn-danger omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("common.cancel")) + '" style="display: none;">' + escapeHtml(t("common.cancel")) + '</button>' +
		'<div class="omnidb__switch--explain omnidb__switch--explain--sm ms-auto me-2" title="' + escapeHtmlAttribute(t("editor.toggle_explain_tooltip")) + '">' +
		'<input id="explainContextToggler' +
		v_tab.id +
		'" type="checkbox" class="omnidb__switch--explain--input">' +
		'<label for="explainContextToggler' +
		v_tab.id +
		'" class="omnidb__switch--explain--label">' +
		'<span><i class="fas fa-th"></i></span>' +
		"</label>" +
		"</div>" +
		'<button id="bt_copy_' +
		v_tab.id +
		'" class="btn btn-sm omnidb__theme__btn--primary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("editor.copy_data")) + '"><i class="far fa-copy fa-light"></i></button>' +
		'<button id="bt_export_' +
		v_tab.id +
		'" class="btn btn-sm omnidb__theme__btn--primary omnidb__tab-actions__btn" title="' + escapeHtmlAttribute(t("editor.export_data")) + '"><i class="far fa-file fa-light"></i></button>' +
		'<select id="sel_export_type_' +
		v_tab.id +
		'" class="form-control omnidb__tab-actions__select" style="width: 80px;"><option selected="selected" value="csv">CSV</option><option value="tsv">TSV</option><option value="xlsx">XLSX</option><option value="json">JSON</option><option value="xml">XML</option><option value="md">Markdown</option><option value="sql">SQL</option></select>' +
		"</div>" +
		"</div>" +
		'<div id="query_resize_line_' +
		v_tab.id +
		'" class="omnidb__resize-line__container" style="width: 100%; height: 5px; cursor: ns-resize;"><div class="resize_line_horizontal" style="height: 0px;"></div><div style="height:5px;"></div></div>' +
		'<div id="query_result_tabs_container' +
		v_tab.id +
		'" class="omnidb__query-result-tabs">' +
		'<div id="query_result_tabs_' +
		v_tab.id +
		'">' +
		"</div>" +
		"</div>";

	// Updating the html.
	v_tab.elementDiv.innerHTML = v_html;

	// Creating tab list at the bottom of the query tab.
	var v_curr_tabs = createTabControl({ p_div: "query_result_tabs_" + v_tab.id });

	// Tab selection callback for `data` tab.
	var v_selectDataTabFunc = function () {
		v_curr_tabs.selectTabIndex(0);
		v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.currQueryTab = "data";
		v_tab.tag.resize();
	};

	// Tab selection callback for `message` tab.
	var v_selectMessageTabFunc = function () {
		v_curr_tabs.selectTabIndex(1);
		v_tag.currQueryTab = "message";
		v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.div_count_notices.style.display = "none";
		v_tab.tag.resize();
	};

	// Tab selection callback for `explain` tab.
	var v_selectExplainTabFunc = function () {
		v_curr_tabs.selectTabIndex(2);
		v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.currQueryTab = "explain";
		v_tab.tag.resize();
	};

	// Creating the `data` tab.
	var v_data_tab = v_curr_tabs.createTab({
		p_name: t("editor.data_tab"),
		p_close: false,
		p_clickFunction: function (e) {
			v_selectDataTabFunc();
		},
	});
	v_data_tab.elementDiv.innerHTML =
		"<div class='p-2 omnidb__query-result-tabs__content omnidb__theme-border--primary'>" +
		"<div id='div_result_" +
		v_tab.id +
		"' class='omnidb__query-result-tabs__content' style='width: 100%; overflow: hidden;'></div>" +
		"</div>";

	// Creating the `message` tab.
	var v_messages_tab = v_curr_tabs.createTab({
		p_name:
			escapeHtml(t("editor.messages_tab")) + " <div id='query_result_tabs_count_notices_" +
			v_tab.id +
			"' class='count_notices' style='display: none;'></div>",
		p_close: false,
		p_clickFunction: function (e) {
			v_selectMessageTabFunc();
		},
	});
	v_messages_tab.elementDiv.innerHTML =
		"<div class='p-2 omnidb__query-result-tabs__content omnidb__theme-border--primary'>" +
		"<div id='div_notices_" +
		v_tab.id +
		"' class='omnidb__query-result-tabs__content' style='width: 100%; overflow: hidden;'></div>" +
		"</div>";
	v_messages_tab.elementA.classList.add("dbms_object");
	v_messages_tab.elementA.classList.add("postgresql_object");

	// Creating the `explain` tab.
	var v_explain_tab = v_curr_tabs.createTab({
		p_name: t("editor.explain"),
		p_close: false,
		p_clickFunction: function (e) {
			v_selectExplainTabFunc();
		},
	});
	v_explain_tab.elementDiv.innerHTML =
		"<div class='p-2 omnidb__query-result-tabs__content omnidb__theme-border--primary'>" +
		"<div id='div_explain_default" +
		v_tab.id +
		"' class='omnidb__query-result-tabs__content omnidb__query-result-tabs__content--explain-default' style='width: 100%; overflow: auto;'></div>" +
		"<div id='div_explain_" +
		v_tab.id +
		"' class='omnidb__query-result-tabs__content omnidb__query-result-tabs__content--explain-legere' style='width: 100%; overflow: hidden;'></div>" +
		"</div>";
	v_explain_tab.elementA.classList.add("dbms_object");
	v_explain_tab.elementA.classList.add("postgresql_object");

	// Result summary (rows / time / start time) lives in the result tab strip,
	// right after the Explain tab (before the explain-mode toggle).
	var v_query_info_div = document.createElement("div");
	v_query_info_div.id = "div_query_info_" + v_tab.id;
	v_query_info_div.className = "omnidb__query-info";
	v_explain_tab.elementA.after(v_query_info_div);

	// Result-strip actions, right of the tabs: Fetch more / Fetch all
	// (centered in the free space between the query summary and the search
	// field), the client-side row filter over the rows already loaded into the
	// result grid (a macOS-style search field) with its fixed-width "shown of
	// total" count, and the full-screen button at the right edge. All share one
	// control height.
	var v_result_actions = document.createElement("div");
	v_result_actions.className = "omnidb__result-actions";
	v_query_info_div.after(v_result_actions);
	v_result_actions.innerHTML =
		'<div class="omnidb__result-actions__fetch">' +
		'<button id="bt_fetch_more_' +
		v_tab.id +
		'" type="button" class="btn btn-sm omnidb__theme__btn--secondary omnidb__result-actions__btn" title="' + escapeHtmlAttribute(t("editor.fetch_more")) + '" style="display: none;">' + escapeHtml(t("editor.fetch_more")) + "</button>" +
		'<button id="bt_fetch_all_' +
		v_tab.id +
		'" type="button" class="btn btn-sm omnidb__theme__btn--secondary omnidb__result-actions__btn" title="' + escapeHtmlAttribute(t("editor.fetch_all")) + '" style="display: none;">' + escapeHtml(t("editor.fetch_all")) + "</button>" +
		"</div>" +
		'<div class="omnidb__searchbox">' +
		'<i class="fas fa-search omnidb__searchbox__icon" aria-hidden="true"></i>' +
		'<input type="text" id="txt_result_filter_' +
		v_tab.id +
		'" class="omnidb__searchbox__input" autocomplete="off" spellcheck="false" placeholder="' + escapeHtmlAttribute(t("query.filter_placeholder")) + '" aria-label="' + escapeHtmlAttribute(t("query.filter_placeholder")) + '">' +
		'<button type="button" class="omnidb__searchbox__clear" tabindex="-1" title="' + escapeHtmlAttribute(t("common.clear")) + '" aria-label="' + escapeHtmlAttribute(t("common.clear")) + '"><span class="omnidb__searchbox__clear-glyph"><i class="fas fa-times"></i></span></button>' +
		"</div>" +
		'<small class="omnidb__result-actions__count"></small>' +
		'<button id="bt_expand_query_result_' +
		v_tab.id +
		'" type="button" class="btn btn-sm omnidb__theme__btn--secondary omnidb__result-actions__btn omnidb__result-actions__btn--icon" title="' + escapeHtmlAttribute(t("query.toggle_fullscreen")) + '"><i class="fas fa-expand"></i></button>';
	var v_filter_input = /** @type {HTMLInputElement} */ (v_result_actions.querySelector(".omnidb__searchbox__input"));
	var v_filter_count = /** @type {HTMLElement} */ (v_result_actions.querySelector(".omnidb__result-actions__count"));
	/** @type {HTMLElement} */ (v_result_actions.querySelector(".omnidb__searchbox__clear")).addEventListener("click", () => {
		v_filter_input.value = "";
		v_filter_input.dispatchEvent(new Event("input"));
		v_filter_input.focus();
	});
	v_filter_input.addEventListener("keydown", (e) => {
		if (e.key === "Escape" && v_filter_input.value) {
			e.stopPropagation();
			v_filter_input.value = "";
			v_filter_input.dispatchEvent(new Event("input"));
		}
	});

	// Creating the editor for `query`.
	var langTools = ace.require("ace/ext/language_tools");
	var v_editor = ace.edit("txt_query_" + v_tab.id);
	v_editor.$blockScrolling = Infinity;
	v_editor.setTheme("ace/theme/" + v_editor_theme);
	v_editor.session.setMode("ace/mode/sql");
	v_editor.setFontSize(Number(v_font_size));
	v_editor.session.setTabSize(v_indent_size || 4);
	v_editor.session.setUseSoftTabs(v_indent_char !== 'tab');
	v_editor.setOption("printMarginColumn", v_ruler_column || 128);
	installEditorFolding(v_editor);

	// Setting custom keyboard shortcuts callbacks.
	var v_ace_text_input = /** @type {HTMLElement} */ (document.getElementById("txt_query_" + v_tab.id)).querySelector(
		".ace_text-input",
	);
	if (v_ace_text_input) {
		v_ace_text_input.addEventListener("keyup", function (event) {
			if (v_connTabControl.selectedTab.tag.enable_autocomplete !== false) {
				autocomplete_start(v_editor, 0, event);
			}
		});
		v_ace_text_input.addEventListener("keydown", function (event) {
			if (v_connTabControl.selectedTab.tag.enable_autocomplete !== false) {
				autocomplete_keydown(v_editor, event);
			} else {
				autocomplete_update_editor_cursor(v_editor, event);
			}
		});
	}

	/** @type {HTMLElement} */ (document.getElementById("txt_query_" + v_tab.id)).addEventListener("contextmenu", function (event) {
		event.stopPropagation();
		event.preventDefault();

		var v_option_list = [
			{
				text: t("common.copy"),
				icon: "fas cm-all fa-terminal",
				action: function () {
					// Getting the value
					var copy_text = v_editor.getValue();
					// Calling copy to clipboard.
					uiCopyTextToClipboard(copy_text);
				},
			},
			{
				text: t("editor.save_as_snippet"),
				icon: "fas cm-all fa-save",
				submenu: {
					elements: buildSnippetContextMenuObjects("save", v_connTabControl.tag.globalSnippets, v_editor),
				},
			},
		];

		if (v_connTabControl.tag.globalSnippets.files.length != 0 || v_connTabControl.tag.globalSnippets.folders.length != 0)
			v_option_list.push({
				text: t("editor.use_snippet"),
				icon: "fas cm-all fa-scroll",
				submenu: {
					elements: buildSnippetContextMenuObjects("load", v_connTabControl.tag.globalSnippets, v_editor),
				},
			});
		v_option_list.push(
			renameMenuEntry(
				v_editor,
				event.clientX,
				event.clientY,
				function () {
					return v_owner_conn_tab.tag.selectedDatabaseIndex;
				},
				function () {
					return v_owner_conn_tab.id;
				},
			),
			...navigationMenuEntries(
				v_editor,
				event.clientX,
				event.clientY,
				function () {
					return v_owner_conn_tab.tag.selectedDatabaseIndex;
				},
				function () {
					return v_owner_conn_tab.id;
				},
			),
		);
		customMenu(
			{
				x: event.clientX + 5,
				y: event.clientY + 5,
			},
			v_option_list,
			null,
		);
	});

	// Remove shortcuts from ace in order to avoid conflict with omnidb shortcuts
	v_editor.commands.bindKey("ctrl-space", null);
	v_editor.commands.bindKey("alt-e", null);
	v_editor.commands.bindKey("Cmd-,", null);
	v_editor.commands.bindKey("Ctrl-,", null);
	v_editor.commands.bindKey("Cmd-Delete", null);
	v_editor.commands.bindKey("Ctrl-Delete", null);
	v_editor.commands.bindKey("Ctrl-Up", null);
	v_editor.commands.bindKey("Ctrl-Down", null);
	v_editor.commands.bindKey("Up", null);
	v_editor.commands.bindKey("Down", null);
	v_editor.commands.bindKey("Tab", null);

	// Setting the autofocus for the editor component.
	/** @type {HTMLElement} */ (document.getElementById("txt_query_" + v_tab.id)).onclick = function () {
		v_editor.focus();
	};

	// Updating the tab_db_id.
	var v_tab_db_id = null;
	if (p_tab_db_id) {
		v_tab_db_id = p_tab_db_id;
	}

	// Creating the exportData action for the tab.
	//
	// Runs the export query on the backend (so it covers the full result
	// set, not just whatever page is currently rendered in the grid, and
	// picks up the user's CSV delimiter/encoding settings). In the desktop
	// app, asks /export_save_dialog/ to relay a native "Save As" for the
	// resulting temp file to wails-app — that's a plain same-origin HTTP
	// hop rather than a direct Wails binding call (window.go/window.runtime),
	// because this page is loaded via a full top-level navigation to
	// go-server's own origin and never gets those injected (see
	// go-server/export_save_dialog.go's comment for the full story).
	// /export_save_dialog/ only exists at all when go-server is listening
	// on loopback (see main.go), which a network-accessible "-H" deployment
	// isn't — gv_desktopMode is false there (and in any other
	// browser/server access), so this falls back to the original browser
	// download-link behavior instead of hitting a 404.
	var v_export_data = function () {
		var v_exp_callback = function (p_data) {
			if (!gv_desktopMode) {
				v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.selectDataTabFunc();
				var v_text =
					'<div style="font-size: 14px;">' + escapeHtml(t("editor.file_ready")) + ' <a class="link_text" href="' +
					escapeHtmlAttribute(p_data.v_data.v_filename) +
					'" download="' +
					escapeHtmlAttribute(p_data.v_data.v_downloadname) +
					'">' + escapeHtml(t("common.save")) + '</a></div>';
				v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.div_result.innerHTML = v_text;
				return;
			}

			fetch("/export_save_dialog/", {
				method: "POST",
				headers: jsonPostHeaders(),
				body: JSON.stringify({
					v_filepath: p_data.v_data.v_filepath,
					v_downloadname: p_data.v_data.v_downloadname,
				}),
			})
				.then(function (p_response) {
					return p_response.json();
				})
				.then(function (p_result) {
					if (p_result.error) {
						showAlert(t("editor.error_saving_file", { error: p_result.error }));
					} else if (p_result.path) {
						showAlert(t("editor.file_exported_to", { path: p_result.path }));
					}
				})
				.catch(function (p_error) {
					showAlert(t("editor.error_saving_file", { error: p_error }));
				});
		};

		var v_exp_query = v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.editor.getValue();
		var v_exp_type = v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.sel_export_type.value;
		querySQL(0, true, v_exp_query, v_exp_callback, true, v_exp_query, "export_" + v_exp_type, true);
	};

	// Same backend export as above (full result set, same formats), but the
	// result goes to the clipboard: the server renders it as plain UTF-8 under a
	// "copy_<format>" command and returns the text in the response.
	var v_copy_data = function () {
		var v_tab_tag = v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag;
		var v_copy_type = v_tab_tag.sel_export_type.value;
		var v_copy_callback = function (p_data) {
			var v_fail = function (p_error) {
				showAlert(t("editor.copy_failed", { error: p_error && p_error.message ? p_error.message : p_error }));
			};
			writeClipboardText(p_data.v_data.v_text)
				.then(function () {
					// The server turns a spreadsheet into tab-separated text for pasting.
					showAlert(t("editor.copied_to_clipboard", { format: v_copy_type === "xlsx" ? "TSV" : v_copy_type.toUpperCase() }));
				})
				.catch(v_fail);
		};
		var v_copy_query = v_tab_tag.editor.getValue();
		querySQL(0, true, v_copy_query, v_copy_callback, true, v_copy_query, "copy_" + v_copy_type, true);
	};

	/**
	 * @param {string} p_text
	 * @returns {Promise<void>}
	 */
	function writeClipboardText(p_text) {
		var v_legacy = function () {
			return new Promise(function (resolve, reject) {
				var v_area = document.createElement("textarea");
				v_area.style.cssText = "position:fixed;opacity:0;height:0;overflow:hidden";
				document.body.appendChild(v_area);
				v_area.value = p_text;
				v_area.select();
				var v_ok = document.execCommand("copy");
				document.body.removeChild(v_area);
				if (v_ok) resolve(undefined);
				else reject(new Error("copy command refused"));
			});
		};
		// WebKit may refuse the async API once the click's user gesture is gone
		// (the text arrives after a server round trip); the legacy path is the fallback.
		if (navigator.clipboard && window.isSecureContext) {
			return navigator.clipboard.writeText(p_text).catch(v_legacy);
		}
		return v_legacy();
	}

	// p_skip_height: the vertical resize-line drag (resizeVertical in
	// workspace.js) already sets div_result's height itself, straight from
	// the drag delta -- calling getBoundingClientRect() here right
	// afterwards to recompute the exact same height a different way forces
	// the browser to synchronously flush that pending style write (and
	// everything else queued this frame) just to answer the read, i.e. a
	// forced layout ("layout thrashing") on every single animation frame of
	// the drag. That's expensive enough to visibly stall unrelated parts of
	// the page repainting too, not just this editor -- passing true from a
	// live drag skips the redundant recompute; every other caller (tab
	// select, sub-tab switch, window resize) has no drag delta to go on and
	// still needs it.
	var v_resizeFunction = function (p_skip_height) {
		var v_tab_tag = v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag;
		if (v_tab_tag.currQueryTab == "data") {
			if (!p_skip_height) {
				v_tab_tag.div_result.style.height =
					window.innerHeight -
					(v_tab_tag.div_result.getBoundingClientRect().top + window.scrollY) -
					1.25 * v_font_size +
					"px";
			}
			// Synchronous -- this used to be deferred behind a flat, un-cleared
			// setTimeout(fn, 400), which (stacked on top of refreshHeights'
			// own setTimeout(fn, 351) in workspace.js) is what made the query
			// editor look like it only resized after the mouse button was
			// released instead of live during a drag.
			if (v_tab_tag.ht != null) {
				v_tab_tag.ht.render();
			}
			if (v_tab_tag.editor != null) {
				v_tab_tag.editor.resize();
			}
		} else if (v_tab_tag.currQueryTab == "message") {
			v_tab_tag.div_notices.style.height =
				window.innerHeight -
				(v_tab_tag.div_notices.getBoundingClientRect().top + window.scrollY) -
				1.25 * v_font_size +
				"px";
		} else if (v_tab_tag.currQueryTab == "explain") {
			v_tab_tag.div_explain_default.style.height =
				window.innerHeight -
				(v_tab_tag.div_explain_default.getBoundingClientRect().top + window.scrollY) -
				1.25 * v_font_size +
				"px";
			v_tab_tag.div_explain.style.height =
				window.innerHeight -
				(v_tab_tag.div_explain.getBoundingClientRect().top + window.scrollY) -
				1.25 * v_font_size +
				"px";
			if (v_tab_tag.explainControl) {
				v_tab_tag.explainControl.resize();
			}
		}
	};

	// Setting all tab_tag params.
	var v_tag = {
		tab_id: v_tab.id,
		mode: "query",
		editor: v_editor,
		editorDivId: "txt_query_" + v_tab.id,
		exportData: v_export_data,
		copyData: v_copy_data,
		query_info: document.getElementById("div_query_info_" + v_tab.id),
		div_result: document.getElementById("div_result_" + v_tab.id),
		div_notices: document.getElementById("div_notices_" + v_tab.id),
		div_explain: document.getElementById("div_explain_" + v_tab.id),
		div_explain_default: document.getElementById("div_explain_default" + v_tab.id),
		div_count_notices: document.getElementById("query_result_tabs_count_notices_" + v_tab.id),
		sel_filtered_data: document.getElementById("sel_filtered_data_" + v_tab.id),
		sel_export_type: document.getElementById("sel_export_type_" + v_tab.id),
		tab_title_span: v_tab_title_span,
		tab_loading_span: v_tab_loading_span,
		tab_check_span: v_tab_check_span,
		query_tab_status: document.getElementById("query_tab_status_" + v_tab.id),
		query_tab_status_text: document.getElementById("query_tab_status_text_" + v_tab.id),
		bt_start: /** @type {HTMLElement} */ (document.getElementById("bt_start_" + v_tab.id)),
		bt_start_stmt: /** @type {HTMLElement} */ (document.getElementById("bt_start_stmt_" + v_tab.id)),
		bt_fetch_more: /** @type {HTMLElement} */ (document.getElementById("bt_fetch_more_" + v_tab.id)),
		bt_fetch_all: /** @type {HTMLElement} */ (document.getElementById("bt_fetch_all_" + v_tab.id)),
		bt_commit: /** @type {HTMLElement} */ (document.getElementById("bt_commit_" + v_tab.id)),
		bt_rollback: /** @type {HTMLElement} */ (document.getElementById("bt_rollback_" + v_tab.id)),
		bt_indent: /** @type {HTMLElement} */ (document.getElementById("bt_indent_" + v_tab.id)),
		bt_explain: /** @type {HTMLElement} */ (document.getElementById("bt_explain_" + v_tab.id)),
		bt_analyze: /** @type {HTMLElement} */ (document.getElementById("bt_analyze_" + v_tab.id)),
		bt_explain_options: /** @type {HTMLElement} */ (document.getElementById("bt_explain_options_" + v_tab.id)),
		bt_history: /** @type {HTMLElement} */ (document.getElementById("bt_history_" + v_tab.id)),
		bt_cancel: /** @type {HTMLElement} */ (document.getElementById("bt_cancel_" + v_tab.id)),
		bt_copy: /** @type {HTMLElement} */ (document.getElementById("bt_copy_" + v_tab.id)),
		bt_export: /** @type {HTMLElement} */ (document.getElementById("bt_export_" + v_tab.id)),
		check_autocommit: document.getElementById("check_autocommit_" + v_tab.id),
		resize: v_resizeFunction,
		state: 0,
		context: null,
		tabControl: v_connTabControl.selectedTab.tag.tabControl,
		queryTabControl: v_curr_tabs,
		/** @type {string|null} */
		currQueryTab: null,
		connTab: v_connTabControl.selectedTab,
		currDatabaseIndex: null,
		tab_db_id: v_tab_db_id,
		tempData: [],
		commandHistory: {
			modal: document.getElementById("modal_command_history_" + v_tab.id),
			div: document.getElementById("command_history_div_" + v_tab.id),
			headerDiv: document.getElementById("command_history_header_" + v_tab.id),
			gridDiv: document.getElementById("command_history_grid_" + v_tab.id),
			grid: null,
			currentPage: 1,
			pages: 1,
			spanNumPages: null,
			spanCurrPage: null,
			inputStartedFrom: null,
			inputStartedFromLastValue: null,
			inputStartedTo: null,
			inputStartedToLastValue: null,
			inputCommandContains: null,
			inputCommandContainsLastValue: null,
		},
	};

	// Setting the v_tab_tag.
	v_tab.tag = v_tag;
	v_tag.selectDataTabFunc = v_selectDataTabFunc;
	v_tag.selectMessageTabFunc = v_selectMessageTabFunc;
	v_tag.selectExplainTabFunc = v_selectExplainTabFunc;

	// Toolbar bindings. These replace the on*= attributes the buttons above used
	// to carry inside the HTML string, which were evaluated against the global
	// scope -- see dom_event_bindings.js and README.md.
	//
	// Each handler resolves the tab it acts on the same way it always did, from
	// v_connTabControl.selectedTab, rather than closing over v_tab: only the
	// selected tab's toolbar is on screen to be clicked, so the two are the same
	// element, and keeping the existing lookup keeps the behaviour identical.
	// Local history: snapshots of the editor text, per connection of the owning tab.
	var v_owner_conn_tab = v_connTabControl.selectedTab;
	installEditorHistory(
		v_editor,
		function () {
			return v_owner_conn_tab.tag.selectedDatabaseIndex;
		},
		/** @type {HTMLElement} */ (document.getElementById("bt_local_history_" + v_tab.id)),
	);
	/** @type {HTMLElement} */ (document.getElementById("bt_chart_" + v_tab.id)).addEventListener("click", () => showResultChart(v_tag));
	/** @type {HTMLElement} */ (document.getElementById("bt_compare_" + v_tab.id)).addEventListener("click", () => openCompareDialog());
	/** @type {HTMLElement} */ (document.getElementById("bt_schedules_" + v_tab.id)).addEventListener("click", () =>
		openSchedulesDialog(
			() => v_editor.getSelectedText() || v_editor.getValue(),
			() => v_owner_conn_tab.tag.selectedDatabaseIndex,
		),
	);
	installScriptRestore(
		/** @type {HTMLElement} */ (document.getElementById("bt_run_script_" + v_tab.id)),
		function () {
			return v_owner_conn_tab.tag.selectedDatabaseIndex;
		},
		function () {
			return v_owner_conn_tab.id;
		},
	);
	installEditorRename(
		v_editor,
		function () {
			return v_owner_conn_tab.tag.selectedDatabaseIndex;
		},
		function () {
			return v_owner_conn_tab.id;
		},
	);
	installEditorNavigation(
		v_editor,
		function () {
			return v_owner_conn_tab.tag.selectedDatabaseIndex;
		},
		function () {
			return v_owner_conn_tab.id;
		},
	);
	installEditorInspections(
		v_editor,
		function () {
			return v_owner_conn_tab.tag.selectedDatabaseIndex;
		},
		function () {
			return v_owner_conn_tab.id;
		},
	);
	v_tag.filter_input = v_filter_input;
	v_tag.filter_count = v_filter_count;
	v_filter_input.addEventListener("input", () => applyResultFilter(v_tag));
	v_tag.bt_start.addEventListener("click", () => querySQL(0));
	v_tag.bt_start_stmt.addEventListener("click", () => querySQL(0, false, getStatementAtCursor()));
	v_tag.bt_fetch_more.addEventListener("click", () => querySQL(1));
	v_tag.bt_fetch_all.addEventListener("click", () => querySQL(2));
	v_tag.bt_commit.addEventListener("click", () => querySQL(3));
	v_tag.bt_rollback.addEventListener("click", () => querySQL(4));
	v_tag.bt_cancel.addEventListener("click", () => cancelSQL());
	v_tag.bt_indent.addEventListener("click", () => indentSQL());
	v_tag.bt_history.addEventListener("click", () => showCommandList());
	v_tag.bt_explain.addEventListener("click", () => getExplain(0));
	v_tag.bt_analyze.addEventListener("click", () => getExplain(1));
	v_tag.bt_explain_options.addEventListener("click", () => {
		const tree = v_connTabControl.selectedTab.tag.tree;
		openExplainOptionsDialog((tree && tree.tag && tree.tag.version_num) || 0);
	});
	// bt_export used to be looked up by an id no element carried, so this tag
	// entry was permanently null. The button has the id now.
	v_tag.bt_export.addEventListener("click", () => v_tag.exportData());
	v_tag.bt_copy.addEventListener("click", () => v_tag.copyData());
	/** @type {HTMLElement} */ (document.getElementById("bt_close_command_history_" + v_tab.id)).addEventListener(
		"click",
		() => closeCommandHistory(),
	);
	/** @type {HTMLElement} */ (document.getElementById("query_resize_line_" + v_tab.id)).addEventListener(
		"mousedown",
		(event) => resizeVertical(event),
	);
	/** @type {HTMLElement} */ (document.getElementById("explainContextToggler" + v_tab.id)).addEventListener(
		"click",
		() => toggleExplainContext(),
	);
	/** @type {HTMLElement} */ (document.getElementById("bt_expand_query_result_" + v_tab.id)).addEventListener(
		"click",
		() => toggleExpandToPanelView("query_result_tabs_container" + v_tab.id),
	);

	// Autosave: persist title/editor text shortly after every change, not only
	// when a query runs (a restored tab sets saved_* itself after filling the
	// editor, so restoring doesn't write straight back what it just read).
	v_tag.saved_snippet = "";
	v_tag.saved_title = null;
	v_tag.editor.session.on("change", () => scheduleTabSave(v_tag));
	rememberActiveTab(v_tag);
	if (!v_tab_db_id) scheduleTabSave(v_tag);

	// The tab is selected (and its select handler run) before v_tab.tag and the
	// editor exist, so that handler can't focus it -- do it here, so a new tab
	// can be typed into straight away. Deferred once more because the click that
	// created the tab (the "+" button) takes focus after this handler returns.
	v_editor.focus();
	setTimeout(() => {
		if (!v_tag.closed && v_tab.selected) v_editor.focus();
	}, 0);

	// Selecting the `data` tab by default.
	v_selectDataTabFunc();

	// Creating `Add` tab in the `inner_query` tab list
	var v_add_tab = v_connTabControl.selectedTab.tag.tabControl.createTab({
		p_icon: '<i class="fas fa-plus"></i>',
		p_close: false,
		p_selectable: false,
		p_isDraggable: false,
		p_clickFunction: function (e) {
			showMenuNewTab(e);
		},
	});
	v_add_tab.elementA.classList.add("omnidb__tab-menu__link--compact");
	v_add_tab.tag = {
		mode: "add",
	};


	// Requesting an update on the workspace layout and sizes.
	setTimeout(function () {
		v_resizeFunction();
	}, 10);
	adjustQueryTabObjects(false);
	v_editor.focus();

	// Sets a render refresh for the grid on the commandHistory.modal after the modal is fully loaded
	// Bootstrap dispatches this as a real DOM event, no jQuery needed to listen for it.
	v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.commandHistory.modal.addEventListener(
		"shown.bs.modal",
		function () {
			v_connTabControl.selectedTab.tag.tabControl.selectedTab.tag.commandHistory.grid.render();
		},
	);
};

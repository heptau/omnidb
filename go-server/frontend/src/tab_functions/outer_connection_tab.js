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

import { rememberActiveTab } from "../tab_persistence.js";
import { bindSearchbox, searchboxHtml } from "../searchbox.js";
import { endLoading } from "../ajax_control_bridge.js";
import { installTreeSearch } from "../tree_search.js";
import { beforeCloseTab } from "../create_tab_functions.js";
import { editCellData } from "../header_actions.js";
import { createRequest } from "../long_polling.js";
import { cancelMonitorUnits } from "../monitoring.js";
import { showAlert } from "../notification_control.js";
import { refreshNotifyPane, startNotifyForConnTab } from "../panel_functions/outer_notify_panel.js";
import { refreshConnectedUsersPane } from "../panel_functions/outer_connected_users_panel.js";
import { refreshMonitoringPane, startMonitoringForConnTab } from "../panel_functions/outer_monitoring_panel.js";
import { escapeHtml, escapeHtmlAttribute, v_queryRequestCodes } from "../query.js";
import { whiteHtmlRenderer } from "../renderers.js";
import { isSectionActive, switchSection } from "../section_switcher.js";
import { t } from "../i18n.js";
import { createTabControl } from "../tabs.js";
import {
	changeDatabase,
	checkTabStatus,
	refreshHeights,
	refreshTreeHeight,
	resizeConnectionHorizontal,
	resizeTreeVertical,
	showMenuNewTab,
	toggleTreeContainer,
	toggleTreeTabsContainer,
	uiCopyTextToClipboard,
} from "../workspace.js";

// Refreshes the Notify section's content pane whenever the selected/open
// connection tabs change, but only while Notify is actually the section
// being shown -- reachable even while parked on Notify, since the shared
// strip (v_connTabControl.tabMenu) is physically relocated there and stays
// fully interactive. A no-op the rest of the time, same as
// resizeSnippetPanel's own self-guard in workspace.js.
function refreshNotifyPaneIfActive() {
	if (isSectionActive("notify")) refreshNotifyPane();
}

// Same idea, for the Connected Users section (see outer_connected_users_panel.js).
function refreshConnectedUsersPaneIfActive() {
	if (isSectionActive("connected_users")) refreshConnectedUsersPane();
}

// Same idea, for the Monitoring section (see outer_monitoring_panel.js).
function refreshMonitoringPaneIfActive() {
	if (isSectionActive("monitoring")) refreshMonitoringPane();
}


// Local, not imported from connections.js: that module already imports from
// workspace.js, which imports from this file, so importing connections.js
// here would create a cycle. Kept in sync by hand with connections.js's
// ENVIRONMENT_META -- same 4-entry whitelist, just the tab accent class.
var ENVIRONMENT_TAB_CLASS = {
	production: "omnidb__tab--env-production",
	uat: "omnidb__tab--env-uat",
	development: "omnidb__tab--env-development",
	archive: "omnidb__tab--env-archive",
};

/**
 * @param {any} p_index
 * @param {boolean} [p_create_query_tab]
 * @param {string|false} [p_name]
 * @param {string|false} [p_tooltip_name]
 */
export var v_createConnTabFunction = function (p_index, p_create_query_tab = true, p_name = false, p_tooltip_name = false) {
	// This builds real, laid-out DOM below (Ace editors, Handsontable grids,
	// getBoundingClientRect()-based sizing), which all assume a visible
	// container. The "+" Add Connection tab is reachable from the Notify
	// section too now (it lives on the shared strip, relocated there per
	// section_switcher.js), so a click there must land on Database *first* --
	// otherwise Ace's renderer throws (RangeError: Invalid typed array
	// length) building a Console/Query tab inside a display:none section,
	// leaving that inner tab's .tag unset and every close attempt on this
	// outer tab afterward throwing on the null tag.
	switchSection("database");

	// Creating the first outer tab without any connections created.
	if (v_connTabControl.tag.connections.length == 0) {
		v_connTabControl.selectTabIndex(v_connTabControl.tabList.length - 2);
		showAlert(t("connections.create_connections_first"));
	} else {
		// v_connTabControl.removeLastTab();

		let v_conn = v_connTabControl.tag.connections[0];
		for (let i = 0; i < v_connTabControl.tag.connections.length; i++) {
			if (v_connTabControl.tag.connections[i].v_conn_id === p_index) {
				v_conn = v_connTabControl.tag.connections[i];
			}
		}
		var v_conn_name = "";
		if (p_name) {
			v_conn_name = p_name;
		}
		if (v_conn_name === "" && v_conn.v_alias && v_conn.v_alias !== "") {
			v_conn_name = escapeHtml(v_conn.v_alias);
		}
		if (v_conn.v_read_only) {
			v_conn_name = '<i class="fas fa-lock me-1" title="' + escapeHtmlAttribute(t("connections.read_only_badge")) + '"></i>' + v_conn_name;
		}
		if (!p_tooltip_name) {
			p_tooltip_name = "";

			if (v_conn.v_conn_string && v_conn.v_conn_string !== "") {
				if (v_conn.v_alias) {
					p_tooltip_name += '<h5 class="my-1">' + escapeHtml(v_conn.v_alias) + "</h5>";
				}
				p_tooltip_name += '<div class="mb-1">' + escapeHtml(v_conn.v_conn_string) + "</div>";
			} else {
				if (v_conn.v_alias) {
					p_tooltip_name += '<h5 class="my-1">' + escapeHtml(v_conn.v_alias) + "</h5>";
				}
				if (v_conn.v_details1) {
					p_tooltip_name += '<div class="mb-1">' + escapeHtml(v_conn.v_details1) + "</div>";
				}
				if (v_conn.v_details2) {
					p_tooltip_name += '<div class="mb-1">' + escapeHtml(v_conn.v_details2) + "</div>";
				}
			}
		}

		let v_icon = '<img src="' + v_url_folder + "/static/OmniDB_app/images/" + v_conn.v_db_type;
		if (
			v_conn.v_db_type === "postgresql" ||
			v_conn.v_db_type === "oracle" ||
			v_conn.v_db_type === "mariadb" ||
			v_conn.v_db_type === "mysql" ||
			v_conn.v_db_type === "sqlite" ||
			v_conn.v_db_type === "mssql" ||
			v_conn.v_db_type === "firebird"
		) {
			v_icon += '.svg"/>';
		} else {
			v_icon += '_medium.png"/>';
		}

		var v_tab = v_connTabControl.createTab({
			p_icon: v_icon,
			p_class: ENVIRONMENT_TAB_CLASS[v_conn.v_environment] || false,
			p_name: v_conn_name,
			p_selectFunction: function () {
				if (this.tag != null) {
					checkTabStatus(this);
					refreshHeights(true);
				}
				if (this.tag != null && this.tag.tabControl != null && this.tag.tabControl.selectedTab.tag.editor != null) {
					this.tag.tabControl.selectedTab.tag.editor.focus();
				}
				refreshNotifyPaneIfActive();
				refreshConnectedUsersPaneIfActive();
				refreshMonitoringPaneIfActive();
				if (this.tag != null && this.tag.tabControl != null && this.tag.tabControl.selectedTab?.tag?.mode == "query") {
					rememberActiveTab(this.tag.tabControl.selectedTab.tag);
				}
			},
			p_close: true,
			p_closeFunction: function (e, p_tab) {
				var v_this_tab = p_tab;
				beforeCloseTab(e, function () {
					var v_tabs_to_remove = [];

					var v_message_data = { tab_id: p_tab.tag.tab_id, tab_db_id: null };
					v_tabs_to_remove.push(v_message_data);

					// Monitoring's polling loop is client-driven (setTimeout per
					// unit, unlike Notify's server-pushed session), so it needs an
					// explicit stop here -- this connection tab closing is the one
					// place its dashboard's lifetime ends.
					if (p_tab.tag.monitoring) {
						p_tab.tag.monitoring.tab_active = false;
						cancelMonitorUnits(p_tab.tag.monitoring);
					}

					for (var i = 0; i < p_tab.tag.tabControl.tabList.length; i++) {
						var v_tab = p_tab.tag.tabControl.tabList[i];
						if (v_tab.tag != null) {
							if (
								v_tab.tag.mode == "query" ||
								v_tab.tag.mode == "edit" ||
								v_tab.tag.mode == "console"
							) {
								var v_message_data = { tab_id: v_tab.tag.tab_id, tab_db_id: null };
								if (v_tab.tag.mode == "query") v_message_data.tab_db_id = v_tab.tag.tab_db_id;
								v_tabs_to_remove.push(v_message_data);
							}
						}

						if (v_tab.tag.tabCloseFunction) v_tab.tag.tabCloseFunction(v_tab.tag);
					}
					if (v_tabs_to_remove.length > 0) {
						createRequest(v_queryRequestCodes.CloseTab, v_tabs_to_remove);
					}
					v_this_tab.removeTab();
					// The CloseTab message above already tore down this
					// connection's notify session backend-side (see
					// longpolling.go's requestTypeCloseTab, which closes one
					// for every tab_id in that batch -- this tab's own id is
					// always the first entry, pushed above). removeTab()
					// already moved v_connTabControl.selectedTab to whatever
					// tab (or none) takes its place, so this just needs to
					// catch the Notify pane up to that if it is being shown.
					refreshNotifyPaneIfActive();
					refreshConnectedUsersPaneIfActive();
					refreshMonitoringPaneIfActive();
				});
			},
			p_tooltip_name: p_tooltip_name,
		});

		v_connTabControl.selectTab(v_tab);

		var v_width = Math.ceil((300 / window.innerWidth) * 100);
		var v_complement_width = 100 - v_width;
		var v_html =
			'<div style="position: relative; height: 100%;">' +
			"<div style=\"display: grid; grid-template-areas: 'left splitter right'; grid-template-columns: auto 12px minmax(0, 1fr); height: 100%;\">" +
			'<div id="' +
			v_tab.id +
			'_div_left" class="omnidb__workspace__div-left col" style="grid-area: left; max-width: 300px; width: 300px;">' +
			'<div class="omnidb__workspace__content-left">' +
			'<div id="' +
			v_tab.id +
			'_details" class="omnidb__workspace__connection-details"></div>' +
			'<div class="omnidb__tree-filter" id="' +
			v_tab.id +
			'_tree_filter">' +
			searchboxHtml({ placeholder: t("tree.filter_placeholder"), block: true }) +
			'<div class="omnidb__tree-filter__status" id="' +
			v_tab.id +
			'_tree_status" style="display: none;"></div>' +
			"</div>" +
			'<div id="' +
			v_tab.id +
			'_tree" style="overflow-y: auto; flex-grow: 1; min-height: 0; transition: scroll 0.3s;"></div>' +
			'<div id="' +
			v_tab.id +
			'_left_resize_line_horizontal" class="resize_line_horizontal omnidb__resize-line__container" style="position: relative; width: 100%; height: 12px; cursor: ns-resize;">' +
			'<button id="bt_toggle_tree_tabs_' +
			v_tab.id +
			'" type="button" class="omnidb__tree-tabs__toggler" title="' + t("workspace.toggle_properties_ddl_panel") + '"><i class="fas fa-arrows-alt-v"></i></button>' +
			"</div>" +
			'<div id="tree_tabs_parent_' +
			v_tab.id +
			'" class="omnidb__tree-tabs" style="position: relative; flex-shrink: 0; flex-basis: 280px;">' +
			'<div id="' +
			v_tab.id +
			'_loading" class="div_loading" style="z-index: 1000;">' +
			'<div class="div_loading_cover"></div>' +
			'<div class="div_loading_content">' +
			'  <div class="spinner-border text-primary" style="width: 4rem; height: 4rem;" role="status">' +
			'    <span class="sr-only ">' + t("common.loading") + '</span>' +
			"  </div>" +
			"</div>" +
			"</div>" +
			'<div id="tree_tabs_' +
			v_tab.id +
			'" class="omnidb__tree-tabs__container" style="position: relative;"></div>' +
			"</div>" +
			"</div>" +
			"</div>" + //.div_left
			'<div id="connection_resize_line_' +
			v_tab.id +
			'" style="grid-area: splitter; position: relative; height: 100%; width: 12px; cursor: ew-resize; z-index: 10; background-color: var(--panel-bg);">' +
			'<div class="resize_line_vertical omnidb__resize-line__container" style="height: 100%;"></div>' +
			'<button id="bt_toggle_tree_container_' +
			v_tab.id +
			'" type="button" class="omnidb__tree__toggler" title="' + t("workspace.toggle_database_tree") + '"><i class="fas fa-arrows-alt-h"></i></button>' +
			"</div>" +
			'<div id="' +
			v_tab.id +
			'_div_right" class="omnidb__workspace__div-right col" style="grid-area: right; position: relative;">' +
			'<div id="' +
			v_tab.id +
			'_tabs" class="w-100"></div>' +
			"</div>" + //.div_right
			"</div>" + //.row
			"</div>";

		var v_tab_title_span = v_tab.elementA.querySelector(".omnidb__tab-menu__link-name");
		if (v_tab_title_span) {
			v_tab_title_span.id = "tab_title_" + v_tab.id;
		}

		v_tab.elementDiv.innerHTML = v_html;

		// Bindings for the two resize lines and two togglers just built above,
		// replacing the on*= attributes they carried -- see dom_event_bindings.js
		// and README.md. The toggler ids were only needed because these elements
		// had none; toggleTreeTabsContainer's two arguments used to be spliced into
		// the attribute as string literals.
		/** @type {HTMLElement} */ (document.getElementById(v_tab.id + "_left_resize_line_horizontal")).addEventListener(
			"mousedown",
			(event) => resizeTreeVertical(event),
		);
		/** @type {HTMLElement} */ (document.getElementById("connection_resize_line_" + v_tab.id)).addEventListener(
			"mousedown",
			(event) => resizeConnectionHorizontal(event),
		);
		// Both togglers now live inside their resize line's own hit-area (a
		// deliberate move -- see the html above), so a click on either one
		// bubbles up into that same mousedown listener first and would
		// otherwise also kick off a drag. stopPropagation on the button's own
		// mousedown keeps that from happening without touching the drag
		// handlers themselves.
		/** @type {HTMLElement} */ (document.getElementById("bt_toggle_tree_tabs_" + v_tab.id)).addEventListener(
			"mousedown",
			(event) => event.stopPropagation(),
		);
		/** @type {HTMLElement} */ (document.getElementById("bt_toggle_tree_tabs_" + v_tab.id)).addEventListener(
			"click",
			() => toggleTreeTabsContainer("tree_tabs_parent_" + v_tab.id),
		);
		/** @type {HTMLElement} */ (document.getElementById("bt_toggle_tree_container_" + v_tab.id)).addEventListener(
			"mousedown",
			(event) => event.stopPropagation(),
		);
		/** @type {HTMLElement} */ (document.getElementById("bt_toggle_tree_container_" + v_tab.id)).addEventListener(
			"click",
			() => toggleTreeContainer(),
		);

		// Tab control under the tree
		var v_treeTabs = createTabControl({ p_div: "tree_tabs_" + v_tab.id });

		// Functions called when Properties and DDL tabs are clicked on
		var v_selectPropertiesTabFunc = function () {
			v_treeTabs.selectTabIndex(0);
			v_connTabControl.selectedTab.tag.currTreeTab = "properties";
			refreshTreeHeight();
		};

		var v_selectDDLTabFunc = function () {
			v_treeTabs.selectTabIndex(1);
			v_connTabControl.selectedTab.tag.currTreeTab = "ddl";
			refreshTreeHeight();
		};

		var v_properties_tab = v_treeTabs.createTab({
			p_name: t("workspace.properties_tab"),
			p_close: false,
			p_clickFunction: function (e) {
				v_selectPropertiesTabFunc();
			},
		});
		var v_ddl_tab = v_treeTabs.createTab({
			p_name: t("workspace.ddl_tab"),
			p_close: false,
			p_clickFunction: function (e) {
				v_selectDDLTabFunc();
			},
		});
		v_treeTabs.selectTabIndex(0);

		// Tab control on the right (for queries, consoles, etc)
		// var v_currTabControl = createTabControl({ p_div: v_tab.id + '_tabs' });
		var v_currTabControl = createTabControl({
			p_div: v_tab.id + "_tabs",
			p_hierarchy: "secondary",
		});
		var v_add_tab = v_currTabControl.createTab({
			p_icon: '<i class="fas fa-plus"></i>',
			p_close: false,
			p_selectable: false,
			p_isDraggable: false,
			p_clickFunction: function (e) {
				showMenuNewTab(e);
			},
		});
		v_add_tab.elementA.classList.add("omnidb__tab-menu__link--compact");

		//DDL editor
		var v_ddl_div = v_ddl_tab.elementDiv;

		var langTools = ace.require("ace/ext/language_tools");
		var v_editor = ace.edit(v_ddl_tab.elementDiv);
		v_editor.$blockScrolling = Infinity;
		v_editor.setTheme("ace/theme/" + v_editor_theme);
		v_editor.session.setMode("ace/mode/sql");

		v_editor.setFontSize(Number(v_font_size));
		v_editor.session.setTabSize(v_indent_size || 4);
		v_editor.session.setUseSoftTabs(v_indent_char !== 'tab');
		v_editor.setOption("printMarginColumn", v_ruler_column || 128);

		v_editor.commands.bindKey("ctrl-space", null);

		//Remove shortcuts from ace in order to avoid conflict with omnidb shortcuts
		v_editor.commands.bindKey("Cmd-,", null);
		v_editor.commands.bindKey("Ctrl-,", null);
		v_editor.commands.bindKey("Cmd-Delete", null);
		v_editor.commands.bindKey("Ctrl-Delete", null);
		v_editor.commands.bindKey("Ctrl-Up", null);
		v_editor.commands.bindKey("Ctrl-Down", null);
		v_editor.setReadOnly(true);

		v_ddl_div.onclick = function () {
			v_editor.focus();
		};

		//Properties Grid
		v_properties_tab.elementDiv.innerHTML =
			"<div class='p-2 omnidb__theme-border--primary'>" +
			"<div id='div_properties_result_" +
			v_tab.id +
			"' style='width: 100%; overflow: hidden;'></div>" +
			"</div>";
		var v_divProperties = document.getElementById("div_properties_result_" + v_tab.id);
		// v_divProperties.classList.add('omnidb__theme-border--primary');
		// v_divProperties.style.overflow = 'hidden';
		var v_ddlProperties = v_ddl_tab.elementDiv;

		var columnProperties = [];

		/** @type {any} */
		var col = {};
		col.title = t("workspace.property_column");
		col.readOnly = true;
		columnProperties.push(col);

		/** @type {any} */
		var col = {};
		col.title = t("workspace.value_column");
		col.readOnly = true;
		columnProperties.push(col);

		var ht = new Handsontable(v_divProperties, {
			licenseKey: "non-commercial-and-evaluation",
			data: [],
			columns: columnProperties,
			colHeaders: true,
			stretchH: "all",
			autoColumnSize: true,
			manualColumnResize: false,
			minSpareCols: 0,
			minSpareRows: 0,
			fillHandle: false,
			disableVisualSelection: true,
			contextMenu: {
				callback: function (key, options) {
					if (key === "view_data") {
						editCellData(
							this,
							options[0].start.row,
							options[0].start.col,
							this.getDataAtCell(options[0].start.row, options[0].start.col),
							false,
						);
					} else if (key === "copy") {
						uiCopyTextToClipboard(String(this.getDataAtCell(options[0].start.row, options[0].start.col) ?? ""));
					}
				},
				items: {
					copy: {
						name: '<div style=\"position: absolute;\"><i class=\"fas fa-copy cm-all\" style=\"vertical-align: middle;\"></i></div><div style=\"padding-left: 30px;\">Copy</div>',
					},
					view_data: {
						name: '<div style=\"position: absolute;\"><i class=\"fas fa-edit cm-all\" style=\"vertical-align: middle;\"></i></div><div style=\"padding-left: 30px;\">View Content</div>',
					},
				},
			},
			cells: function (row, col, prop) {
				var cellProperties = {};
				cellProperties.renderer = whiteHtmlRenderer;
				return cellProperties;
			},
		});

		var v_tag = {
			tab_id: v_tab.id,
			tabControl: v_currTabControl,
			tabTitle: v_tab_title_span,
			divDetails: document.getElementById(v_tab.id + "_details"),
			divTree: document.getElementById(v_tab.id + "_tree"),
			divTreeTabs: document.getElementById("tree_tabs_parent_" + v_tab.id),
			divProperties: v_divProperties,
			gridProperties: ht,
			gridPropertiesCleared: true,
			divDDL: v_ddlProperties,
			divLoading: document.getElementById(v_tab.id + "_loading"),
			divLeft: document.getElementById(v_tab.id + "_div_left"),
			divRight: document.getElementById(v_tab.id + "_div_right"),
			selectedDatabaseIndex: 0,
			connTabControl: v_connTabControl,
			mode: "connection",
			firstTimeOpen: true,
			TreeTabControl: v_treeTabs,
			treeTabsVisible: true,
			currTreeTab: null,
			ddlEditor: v_editor,
			consoleHistoryFecthed: false,
			consoleHistoryList: null,
		};

		v_tab.tag = v_tag;

		// Search field above the object tree (see tree_search.js).
		installTreeSearch({
			getTab: () => v_tag,
			input: bindSearchbox(/** @type {HTMLElement} */ (document.getElementById(v_tab.id + "_tree_filter"))),
			status: /** @type {HTMLElement} */ (document.getElementById(v_tab.id + "_tree_status")),
			treeDiv: /** @type {HTMLElement} */ (v_tag.divTree),
		});

		v_tag.selectPropertiesTabFunc = v_selectPropertiesTabFunc;
		v_tag.selectDDLTabFunc = v_selectDDLTabFunc;

		var v_index = v_connTabControl.tag.connections[0].v_conn_id;
		if (p_index) {
			v_index = p_index;
		}

		changeDatabase(v_index);

		// Starts (or shows "not supported" for) this connection's NOTIFY
		// session immediately, mirroring the connection tab's own lifetime --
		// see outer_notify_panel.js's module comment for why Notify no
		// longer has an independent open/close step of its own.
		startNotifyForConnTab(v_tab);

		// Same idea for the Monitoring dashboard -- see
		// outer_monitoring_panel.js's module comment.
		startMonitoringForConnTab(v_tab);

		if (p_create_query_tab) {
			v_connTabControl.tag.createQueryTab();
		}

		// Creating `Add` tab in the outer tab list
		// v_connTabControl.createAddTab();


		setTimeout(function () {
			v_selectPropertiesTabFunc();
		}, 10);
	}

	endLoading();
};

export function refreshOuterConnectionHeights() {
	var v_tab_tag = v_connTabControl.selectedTab.tag;
	if (v_tab_tag.divLeft) {
		var v_div_left = v_tab_tag.divLeft;
		var v_div_right = v_tab_tag.divRight;

		var v_totalHeight = window.innerHeight - (v_div_left.getBoundingClientRect().top + window.scrollY);
		v_div_left.style["height"] = v_totalHeight + "px";

		// Checking if the element is shrunk before resizing children elements.
		var v_is_shrunk = v_div_left.classList.contains("omnidb__workspace__div-left--shrink");
		// if (!v_is_shrunk) {
		var v_totalWidth = v_connTabControl.selectedDiv.getBoundingClientRect().width;
		var v_div_left_width_value = v_div_left.getBoundingClientRect().width;
		var v_right_width_value = v_totalWidth - v_div_left_width_value - 12;
		// v_div_left.style['max-width'] = v_div_left_width_value + 'px';
		// v_div_left.style['width'] = v_div_left_width_value + 'px';
		v_div_right.style["max-width"] = v_right_width_value + "px";
		v_div_right.style["width"] = v_right_width_value + "px";
		// v_div_left.style['flex'] = '0 0 ' + v_div_left_width_value + 'px';
		// var v_right_width_value = v_totalWidth - v_div_left_width_value;
		// v_div_right.style['max-width'] = v_right_width_value + 'px';
		// v_div_right.style['flex'] = '0 0 ' + v_right_width_value + 'px';
		// }
	}
}

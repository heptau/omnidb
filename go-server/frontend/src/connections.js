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
/// Startup function.
/// </summary>

import { execAjax, jsonPostHeaders } from "./ajax_control_bridge.js";
import { customMenu } from "./custom_menu.js";
import { showAlert, showConfirm } from "./notification_control.js";
import { parsePgpassText } from "./passwords.js";
import { escapeHtml, escapeHtmlAttribute } from "./query.js";
import { switchSection } from "./section_switcher.js";
import { getDatabaseList, resizeConnectionsHorizontal } from "./workspace.js";
import { t, tn } from "./i18n.js";

// The connection-management markup is always present in workspace.html, so
// these ids are guaranteed to resolve -- this just gets that past tsc
// without a cast at every call site. `any` rather than HTMLElement because
// callers read .value/.checked/.files as well as generic DOM properties.
/** @param {string} id @returns {any} */
function el(id) {
	return document.getElementById(id);
}

// Declared here because these were implicit globals: assigned without
// `var` anywhere in this file, so they leaked onto `window` and were
// shared with every other file in the bundle. They are scratch values
// used and re-read inside a single function each, so a file-level
// declaration keeps the behaviour identical while taking them off the
// global object -- which is what still forces the bundle out of strict
// mode.
var v_conn_data, v_conn_div, v_conn_obj;

function initConnections() {
	v_connections_data = new Object();
	v_connections_data.technologies = null;
	v_connections_data.list_items = [];
	v_connections_data.current_id = -1;
	v_connections_data.current_obj = null;

	// Binding for the resize line between the connection list and the
	// edit form (workspace.html), same drag pattern as the Database
	// section's tree/query divider and the Snippets panel's tree/editor
	// one.
	/** @type {HTMLElement} */ (document.getElementById("connections_resize_line")).addEventListener(
		"mousedown",
		(event) => resizeConnectionsHorizontal(event),
	);

	// Bound once on the container -- which workspace.html ships and
	// showConnectionList only ever refills -- instead of on every rebuild,
	// which would stack a fresh listener per refresh.
	bindConnectionListDrop(el("connection_card_list"));
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initConnections);
else setTimeout(initConnections, 0);

export function startConnectionManagement() {
	getDatabaseList();
	getGroups();
	showConnectionList(true, true);
}

/**
 * Rebuilds the sidebar list of saved connections.
 *
 * @param {boolean} p_show_section
 * @param {boolean} p_change_group
 * @param {() => void} [p_callback] Runs once the sidebar has re-rendered --
 * used by saveConnection to re-select the just-saved connection, which needs
 * the fresh list_items entries this function produces to exist first.
 */
export function showConnectionList(p_show_section, p_change_group, p_callback) {
	var v_conn_id_list = [];
	var v_total_public_conn = 0;

	for (var i = 0; i < v_connTabControl.tabList.length; i++) {
		var v_tab = v_connTabControl.tabList[i];
		if (v_tab.tag && v_tab.tag.mode == "connection") v_conn_id_list.push(v_tab.tag.selectedDatabaseIndex);
		else if (v_tab.tag && v_tab.tag.mode == "outer_terminal" && v_tab.tag.connId != null)
			v_conn_id_list.push(v_tab.tag.connId);
	}

	var input = JSON.stringify({ p_conn_id_list: v_conn_id_list });

	execAjax(
		"/get_connections/",
		input,
		function (p_return) {
			v_connections_data.list_items = [];
			v_connections_data.technologies = p_return.v_data.v_technologies;

			var v_target_div = el("connection_card_list");
			v_target_div.innerHTML =
				'<div id="connections_management_empty_all" class="omnidb__connections__empty" style="display:none;">' +
				"<i class=\"fas fa-plug\"></i>" +
				"<h6>" + escapeHtml(t("connections.no_connections")) + "</h6>" +
				'<button id="bt_empty_all_new_connection" type="button" class="btn btn-sm omnidb__theme__btn--primary">' + escapeHtml(t("connections.new_connection")) + "</button>" +
				"</div>" +
				'<div id="connections_management_empty_with_public" class="omnidb__connections__empty" style="display:none;">' +
				'<i class="fas fa-arrow-up text-info"></i>' +
				"<h6>" + escapeHtml(t("connections.no_connections_public_available")) + "</h6>" +
				'<button id="bt_empty_public_new_connection" type="button" class="btn btn-sm omnidb__theme__btn--primary">' + escapeHtml(t("connections.new_connection")) + "</button>" +
				"</div>" +
				'<div id="connections_management_empty_group" class="omnidb__connections__empty" style="display:none;">' +
				"<h6>" + escapeHtml(t("connections.no_connections_in_group")) + "</h6>" +
				'<button id="bt_empty_group_manage_groups" type="button" class="btn btn-sm omnidb__theme__btn--primary">' + escapeHtml(t("connections.manage_groups")) + "</button>" +
				"</div>";

			// Bindings for the three empty-state buttons just built above,
			// replacing the on*= attributes they carried -- see dom_event_bindings.js
			// and README.md.
			/** @type {HTMLElement} */ (v_target_div.querySelector("#bt_empty_all_new_connection")).addEventListener("click", () =>
				newConnection(),
			);
			/** @type {HTMLElement} */ (v_target_div.querySelector("#bt_empty_public_new_connection")).addEventListener("click", () =>
				newConnection(),
			);
			/** @type {HTMLElement} */ (v_target_div.querySelector("#bt_empty_group_manage_groups")).addEventListener("click", () =>
				manageGroup(),
			);

			// Right-clicking empty space below/between the list items -- item
			// rows stop this from firing for their own row (see the per-item
			// "contextmenu" listener below) via stopPropagation, same
			// reasoning as tree_notify.js's root-vs-node context menu split.
			v_target_div.oncontextmenu = function (e) {
				if (v_target_div.classList.contains("omnidb__connections__list--connection-management")) return;
				e.preventDefault();
				customMenu(
					{ x: e.clientX + 5, y: e.clientY + 5 },
					[
						{
							text: t("connections.new_connection"),
							icon: "fas cm-all fa-plus",
							action: function () {
								newConnection();
							},
						},
						{
							text: t("common.refresh"),
							icon: "fas cm-all fa-sync-alt",
							action: function () {
								showConnectionList(false, true);
							},
						},
					],
					null,
				);
			};

			for (var i = 0; i < p_return.v_data.v_conn_list.length; i++) {
				var v_conn_obj = p_return.v_data.v_conn_list[i];

				var v_item_div = document.createElement("div");
				v_item_div.className = "omnidb__connections__list-item";
				v_target_div.appendChild(v_item_div);

				var v_icon_html;
				var v_title;
				var v_subtitle;

				if (v_conn_obj.technology == "terminal") {
					v_icon_html = '<i class="fas fa-terminal"></i>';
					v_title = v_conn_obj.alias && v_conn_obj.alias !== "" ? v_conn_obj.alias : t("connections.terminal");
					v_subtitle =
						v_conn_obj.tunnel.user + "@" + v_conn_obj.tunnel.server + ":" + v_conn_obj.tunnel.port;
				} else {
					v_icon_html = '<i class="technology-icon node-' + escapeHtml(v_conn_obj.technology) + '"></i>';
					v_title = v_conn_obj.alias;
					if (v_conn_obj.conn_string && v_conn_obj.conn_string != "") {
						v_subtitle = v_conn_obj.conn_string.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, "");
					} else if (v_conn_obj.technology === "sqlite") {
						// No server/port for a file-based connection -- the
						// form only ever collects the file path itself, into
						// conn_form_database (see manageConnection's per-
						// technology enable/disable lists). get_connections
						// (appdb_handlers.go) echoes that column back as
						// "service", not "database" -- falling through to the
						// server:port format below would show a bare ":".
						v_subtitle = v_conn_obj.service;
					} else {
						v_subtitle = (v_conn_obj.user ? v_conn_obj.user + "@" : "") + v_conn_obj.server + ":" + v_conn_obj.port;
					}
				}

				var v_env_meta = ENVIRONMENT_META[v_conn_obj.environment];

				v_item_div.innerHTML =
					'<span class="omnidb__connections__list-item-icon">' +
					v_icon_html +
					"</span>" +
					'<span class="omnidb__connections__list-item-text">' +
					'<span class="omnidb__connections__list-item-title">' +
					(v_env_meta
						? '<span class="omnidb__connections__list-item-env ' + v_env_meta.dotClass + '" title="' + v_env_meta.label + '"></span>'
						: "") +
					'<span class="omnidb__connections__list-item-title-text">' +
					escapeHtml(v_title) +
					"</span>" +
					(v_conn_obj.read_only
						? '<i class="fas fa-lock ms-2" title="' + escapeHtmlAttribute(t("connections.read_only_badge")) + '"></i>'
						: "") +
					"</span>" +
					'<span class="omnidb__connections__list-item-subtitle">' +
					escapeHtml(v_subtitle) +
					"</span>" +
					"</span>" +
					(v_conn_obj.tunnel && v_conn_obj.tunnel.enabled
						? '<i class="fas fa-key omnidb__connections__list-item-tunnel" title="' + escapeHtmlAttribute(t("connections.uses_ssh_tunnel")) + '"></i>'
						: "");

				var v_checkbox = document.createElement("input");
				v_checkbox.className = "connection-card-checkbox";
				v_checkbox.id = "connection_item_input_" + i;
				v_checkbox.type = "checkbox";
				v_item_div.appendChild(v_checkbox);

				var v_cover_div = document.createElement("label");
				v_cover_div.className = "connection-card-cover m-0";
				v_cover_div.setAttribute("for", "connection_item_input_" + i);
				v_cover_div.innerHTML =
					'<svg class="connection-card-svg" width="42" height="42" viewBox="0 0 42 42" xmlns="http://www.w3.org/2000/svg">' +
					'<path d="M 6 18 L 15 32 L 34 13" stroke-width="4" stroke="#4a81d4" fill="transparent"></path>' +
					'<circle r="19" cx="21" cy="21" stroke-width="2" stroke="#b2b2b2" fill="transparent"></circle>' +
					"</svg>";
				v_item_div.appendChild(v_cover_div);

				v_item_div.addEventListener(
					"click",
					(function (p_conn_obj) {
						return function () {
							// While assigning connections to a group (see manageGroup),
							// a row click should only toggle its checkbox -- via the
							// connection-card-cover label above -- not also open the
							// connection in the detail pane.
							if (v_target_div.classList.contains("omnidb__connections__list--connection-management")) return;
							editConnection(p_conn_obj);
						};
					})(v_conn_obj),
				);

				// Double-clicking a row connects straight away instead of just
				// loading it into the detail form -- same "open it" meaning a
				// double-click carries everywhere else in the app (tree nodes,
				// tabs, etc.).
				v_item_div.addEventListener(
					"dblclick",
					(function (p_conn_obj) {
						return function () {
							if (v_target_div.classList.contains("omnidb__connections__list--connection-management")) return;
							selectConnection(p_conn_obj);
						};
					})(v_conn_obj),
				);

				v_item_div.addEventListener(
					"contextmenu",
					(function (p_conn_obj) {
						return function (e) {
							if (v_target_div.classList.contains("omnidb__connections__list--connection-management")) return;
							e.preventDefault();
							// Stops the list container's own "empty space" menu
							// (see its oncontextmenu above) from also opening.
							e.stopPropagation();

							var v_options = [
								{
									text: t("common.connect"),
									icon: "fas cm-all fa-plug",
									action: function () {
										selectConnection(p_conn_obj);
									},
								},
								{
									text: t("common.edit"),
									icon: "fas cm-all fa-pen",
									action: function () {
										editConnection(p_conn_obj);
									},
								},
							];

							// Locked connections (see updateDeleteButtonState) can't
							// be deleted at all -- same restriction the detail
							// pane's own Delete button already enforces.
							if (p_conn_obj.locked !== true) {
								v_options.push({
									text: t("common.delete"),
									icon: "fas cm-all fa-times",
									action: function () {
										deleteConnection(p_conn_obj);
									},
								});
							}

							customMenu({ x: e.clientX + 5, y: e.clientY + 5 }, v_options, null);
						};
					})(v_conn_obj),
				);

				bindConnectionDrag(v_item_div, v_target_div);

				// Adding public visuals. Mirrors the old card grid's fade
				// in/out toggle (see toggleConnectionsPublic) -- a public
				// connection starts hidden unless it's already shown, or it's
				// the current user's own.
				if (v_conn_obj.public) {
					v_total_public_conn += 1;
					v_item_div.classList.add("omnidb__connections__list-item--public");
					v_item_div.classList.add("fade");
					if (v_connections_data.show_public || v_conn_obj.is_mine) {
						v_item_div.classList.add("show");
					} else {
						v_item_div.classList.add("d-none");
					}
				}

				v_connections_data.list_items.push({
					data: v_conn_obj,
					item_div: v_item_div,
					checkbox: v_checkbox,
				});
			}

			if (p_show_section) {
				switchSection("connections");
			}

			if (p_change_group) {
				groupChange(el("group_selector").value);
			}

			// Updating total public connections counter.
			el("conn_list_public_counter").innerHTML = v_total_public_conn;

			updateConnectionsTitleInfo();
			updateConnectionSelectionHighlight();

			// A "connect URL" waiting for the list to settle (see
			// prefillNewConnection): the render above resets the detail pane.
			if (v_pending_prefill) {
				var v_prefill = v_pending_prefill;
				v_pending_prefill = null;
				applyPrefill(v_prefill);
			}

			if (p_callback) p_callback();
		},
		null,
		"box",
		true,
	);
}

// --- Manual ordering of the sidebar list (drag & drop) ----------------
//
// The list arrives from get_connections already in this user's own order
// (OmniDB_app_connectionorder, see fetchConnectionsForUser), so all the
// frontend has to do is let a row be dragged to a new slot and post the
// resulting order back -- which is what makes it survive a restart.
//
// Plain HTML5 drag and drop, no library: the dragged row itself is moved
// through the DOM live on dragover (there is no separate placeholder), and
// dragend persists the result.

/** The row currently being dragged, or null. @type {HTMLElement|null} */
var v_conn_drag_item = null;
/** Connection ids in list order when the current drag started. @type {number[]} */
var v_conn_drag_start_order = [];

/**
 * The row the dragged one should be inserted before for a pointer at p_y, or
 * null to drop at the end. Hidden rows -- filtered out by the group selector
 * (display: none) or by the public toggle (d-none) -- are skipped: they have
 * no box on screen to compare against, so they would always look "closest".
 *
 * @param {HTMLElement} p_list_div
 * @param {number} p_y
 * @returns {HTMLElement|null}
 */
function getConnectionDragTarget(p_list_div, p_y) {
	/** @type {HTMLElement|null} */
	var v_closest = null;
	var v_closest_offset = Number.NEGATIVE_INFINITY;
	var v_rows = p_list_div.querySelectorAll(".omnidb__connections__list-item");
	for (var i = 0; i < v_rows.length; i++) {
		var v_row = /** @type {HTMLElement} */ (v_rows[i]);
		if (v_row === v_conn_drag_item || v_row.offsetParent === null) continue;
		var v_box = v_row.getBoundingClientRect();
		var v_offset = p_y - v_box.top - v_box.height / 2;
		if (v_offset < 0 && v_offset > v_closest_offset) {
			v_closest_offset = v_offset;
			v_closest = v_row;
		}
	}
	return v_closest;
}

/** Connection ids in current DOM order. @returns {number[]} */
function currentConnectionOrder() {
	var v_order = [];
	var v_items = v_connections_data.list_items || [];
	var v_rows = el("connection_card_list").querySelectorAll(".omnidb__connections__list-item");
	for (var i = 0; i < v_rows.length; i++) {
		for (var j = 0; j < v_items.length; j++) {
			if (v_items[j].item_div === v_rows[i]) {
				v_order.push(v_items[j].data.id);
				break;
			}
		}
	}
	return v_order;
}

/**
 * Posts the order the rows ended up in, and re-sorts list_items to match so
 * everything else reading it (groupChange, saveGroupConnections, ...) sees the
 * same order as the screen. The whole list is always sent, hidden rows
 * included -- a group filter or the public toggle only hides rows, it must not
 * drop them out of the saved order.
 */
function persistConnectionOrder() {
	var v_order = currentConnectionOrder();
	var v_items = v_connections_data.list_items || [];
	if (v_order.length !== v_items.length) return;

	var v_sorted = [];
	for (var i = 0; i < v_order.length; i++) {
		for (var j = 0; j < v_items.length; j++) {
			if (v_items[j].data.id === v_order[i]) {
				v_sorted.push(v_items[j]);
				break;
			}
		}
	}
	v_connections_data.list_items = v_sorted;

	execAjax(
		"/save_connection_order/",
		JSON.stringify({ p_conn_id_list: v_order }),
		function () {},
		null,
		"box",
		// No loading overlay: reordering is a background detail of a gesture
		// the user already sees the result of.
		false,
	);
}

/**
 * @param {HTMLElement} p_item_div
 * @param {HTMLElement} p_list_div
 */
function bindConnectionDrag(p_item_div, p_list_div) {
	p_item_div.setAttribute("draggable", "true");

	p_item_div.addEventListener("dragstart", function (e) {
		// While assigning connections to a group (see manageGroup) the rows
		// are checkboxes, not a list to arrange -- same guard the click,
		// dblclick and contextmenu handlers use.
		if (p_list_div.classList.contains("omnidb__connections__list--connection-management")) {
			e.preventDefault();
			return;
		}
		v_conn_drag_item = p_item_div;
		v_conn_drag_start_order = currentConnectionOrder();
		if (e.dataTransfer) {
			e.dataTransfer.effectAllowed = "move";
			// Firefox starts no drag at all unless some data is set.
			e.dataTransfer.setData("text/plain", "");
		}
		// Deferred: applying the class synchronously would bake the faded
		// look into the drag image the browser snapshots right after this
		// handler returns.
		setTimeout(function () {
			p_item_div.classList.add("omnidb__connections__list-item--dragging");
		}, 0);
	});

	p_item_div.addEventListener("dragend", function () {
		p_item_div.classList.remove("omnidb__connections__list-item--dragging");
		if (v_conn_drag_item !== p_item_div) return;
		v_conn_drag_item = null;
		var v_order = currentConnectionOrder();
		if (v_order.join(",") !== v_conn_drag_start_order.join(",")) {
			persistConnectionOrder();
		}
	});
}

/**
 * The dragover/drop half of the reordering, bound once per rebuild on the
 * list container itself rather than per row, so the gap between rows and the
 * empty space below the last one are drop targets too.
 *
 * @param {HTMLElement} p_list_div
 */
function bindConnectionListDrop(p_list_div) {
	p_list_div.addEventListener("dragover", function (e) {
		if (v_conn_drag_item === null) return;
		// Without this the drop is refused and dragend reverts the row.
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
		var v_target = getConnectionDragTarget(p_list_div, e.clientY);
		if (v_target === null) {
			if (p_list_div.lastElementChild !== v_conn_drag_item) p_list_div.appendChild(v_conn_drag_item);
		} else if (v_target.previousElementSibling !== v_conn_drag_item) {
			p_list_div.insertBefore(v_conn_drag_item, v_target);
		}
	});

	p_list_div.addEventListener("drop", function (e) {
		if (v_conn_drag_item === null) return;
		// The row is already where dragover put it -- this only stops the
		// browser from treating the drop as a navigation.
		e.preventDefault();
	});
}

export function groupChange(p_value) {
	var v_empty_group_div = el("connections_management_empty_group");

	if (p_value != -1) {
		el("button_group_actions").style.display = "";

		// Filtering group items
		/** @type {any} */
		var v_group_obj = { conn_list: [] };

		// Finding the selected group object
		for (var i = 0; i < v_connections_data.v_group_list.length; i++) {
			if (p_value == v_connections_data.v_group_list[i].id) {
				v_group_obj = v_connections_data.v_group_list[i];
				break;
			}
		}

		var v_group_valid_conn = 0;

		// Going over the list items and adjusting visibility
		for (var i = 0; i < v_connections_data.list_items.length; i++) {
			var v_conn_obj = v_connections_data.list_items[i];

			// Check the div if it belongs to the currently selected group
			if (v_group_obj.conn_list.includes(v_conn_obj.data.id)) {
				v_conn_obj.item_div.style.display = "";
				v_group_valid_conn++;
			} else {
				v_conn_obj.item_div.style.display = "none";
			}
		}

		// Updating visibility of empty group.
		if (v_empty_group_div) {
			if (v_group_valid_conn === 0) {
				v_empty_group_div.style.display = "";
			} else {
				v_empty_group_div.style.display = "none";
			}
		}
	} else {
		// Updating visibility of empty group.
		if (v_empty_group_div) {
			v_empty_group_div.style.display = "none";
		}
		el("button_group_actions").style.display = "none";
		el("group_selector").value = -1;

		// Going over the list items and adjusting visibility
		for (var i = 0; i < v_connections_data.list_items.length; i++) {
			var v_conn_obj = v_connections_data.list_items[i];
			v_conn_obj.item_div.style.display = "";
		}
	}

	updateConnectionsTitleInfo();
}

export function manageGroup() {
	el("group_actions_1").style.display = "none";
	el("group_actions_2").style.display = "";
	el("button_new_connection").setAttribute("disabled", true);
	el("group_selector").setAttribute("disabled", true);
	el("button_new_group").setAttribute("disabled", true);
	el("button_group_actions").setAttribute("disabled", true);

	var v_empty_group_div = el("connections_management_empty_group");
	if (v_empty_group_div) {
		v_empty_group_div.style.display = "none";
	}

	document.querySelectorAll(".omnidb__connections__list").forEach((v_list_el) => {
		v_list_el.classList.add("omnidb__connections__list--connection-management");
	});

	var v_current_group_id = el("group_selector").value;
	/** @type {any} */
	var v_group_obj = null;

	// Finding the selected group object
	for (var i = 0; i < v_connections_data.v_group_list.length; i++) {
		if (v_current_group_id == v_connections_data.v_group_list[i].id) {
			v_group_obj = v_connections_data.v_group_list[i];
			break;
		}
	}

	// Going over the list items and adjusting visibility and checkbox
	for (var i = 0; i < v_connections_data.list_items.length; i++) {
		var v_conn_obj = v_connections_data.list_items[i];
		v_conn_obj.item_div.style.display = "";

		// Check the item if it belongs to the currently selected group
		if (v_group_obj.conn_list.includes(v_conn_obj.data.id)) {
			v_conn_obj.checkbox.checked = true;
		}
	}

	updateConnectionsTitleInfo();
}

export function manageGroupSave() {
	el("group_actions_1").style.display = "";
	el("group_actions_2").style.display = "none";

	el("button_new_connection").removeAttribute("disabled");
	el("group_selector").removeAttribute("disabled");
	el("button_new_group").removeAttribute("disabled");
	el("button_group_actions").removeAttribute("disabled");

	document.querySelectorAll(".omnidb__connections__list").forEach((v_list_el) => {
		v_list_el.classList.remove("omnidb__connections__list--connection-management");
	});

	v_conn_data = [];

	// Going over the list items and adjusting checkbox
	for (var i = 0; i < v_connections_data.list_items.length; i++) {
		var v_conn_obj = v_connections_data.list_items[i];
		v_conn_data.push({
			id: v_conn_obj.data.id,
			selected: v_conn_obj.checkbox.checked,
		});
		v_conn_obj.checkbox.checked = false;
	}

	execAjax(
		"/save_group_connections/",
		JSON.stringify({
			// parseInt because a <select>'s value is a string and the backend
			// unmarshals this into an integer, which rejects "1" outright and
			// fails the whole request. See flexInt in go-server/flex_int.go.
			p_group: parseInt(el("group_selector").value, 10),
			p_conn_data_list: v_conn_data,
		}),
		function (p_return) {
			getDatabaseList();
			getGroups();
		},
		null,
		"box",
	);
}

export function newGroupConfirm(p_name) {
	execAjax(
		"/new_group/",
		JSON.stringify({ p_name: p_name }),
		function (p_return) {
			getDatabaseList();
			getGroups();
		},
		null,
		"box",
	);
}

export function renameGroupConfirm(p_id, p_name) {
	execAjax(
		"/edit_group/",
		JSON.stringify({ p_id: p_id, p_name: p_name }),
		function (p_return) {
			getDatabaseList();
			getGroups();
		},
		null,
		"box",
	);
}

export function deleteGroup() {
	// parseInt: see the comment in manageGroupSave.
	var v_group_id = parseInt(el("group_selector").value, 10);

	showConfirm(t("connections.confirm_delete_group"), function () {
		deleteGroupConfirm(v_group_id);
	});
}

export function deleteGroupConfirm(p_group_id) {
	execAjax(
		"/delete_group/",
		JSON.stringify({ p_id: p_group_id }),
		function (p_return) {
			getDatabaseList();
			getGroups();
		},
		null,
		"box",
	);
}

export function newGroup() {
	showConfirm("", function () {
		newGroupConfirm(el("group_name_input").value);
	});

	// showConfirm's content div only renders plain text (see
	// notification_control.js), so the input has to be built as a real DOM
	// node here instead of passed in as an HTML string.
	var v_input = document.createElement("input");
	v_input.id = "group_name_input";
	v_input.className = "form-control";
	v_input.placeholder = t("connections.group_name");
	v_input.style.width = "100%";
	el("modal_message_content").appendChild(v_input);

	v_input.onkeydown = function () {
		if (/** @type {any} */ (event).keyCode == 13) {
			el("modal_message_ok").click();
		} else if (/** @type {any} */ (event).keyCode == 27) {
			el("modal_message_cancel").click();
		}
	};
	setTimeout(function () {
		v_input.focus();
	}, 500);
}

export function renameGroup() {
	var v_select = el("group_selector");
	showConfirm("", function () {
		// parseInt: see the comment in manageGroupSave.
		renameGroupConfirm(parseInt(el("group_selector").value, 10), el("group_name_input").value);
	});

	// See newGroup's comment above — built as a real DOM node, not an HTML
	// string, so showConfirm's plain-text content div actually renders it.
	var v_input = document.createElement("input");
	v_input.id = "group_name_input";
	v_input.className = "form-control";
	v_input.placeholder = t("connections.group_name");
	v_input.style.width = "100%";
	v_input.value = v_select.options[v_select.selectedIndex].text;
	el("modal_message_content").appendChild(v_input);

	v_input.onkeydown = function () {
		if (/** @type {any} */ (event).keyCode == 13) {
			el("modal_message_ok").click();
		} else if (/** @type {any} */ (event).keyCode == 27) {
			el("modal_message_cancel").click();
		}
	};
	setTimeout(function () {
		v_input.focus();
		v_input.selectionStart = v_input.selectionEnd = 10000;
	}, 500);
}

export function getGroups() {
	execAjax(
		"/get_groups/",
		JSON.stringify({}),
		function (p_return) {
			v_connections_data.v_group_list = p_return.v_data;
			var select = el("group_selector");
			var current_value = select.value;
			select.innerHTML = "";
			var option = document.createElement("option");
			option.value = "-1";
			option.textContent = t("connections.all_connections");
			select.appendChild(option);
			var found = false;
			for (var i = 0; i < p_return.v_data.length; i++) {
				option = document.createElement("option");
				option.value = p_return.v_data[i].id;
				option.textContent = p_return.v_data[i].name;
				if (option.value == current_value) {
					option.selected = true;
					found = true;
				}
				select.appendChild(option);
			}
			if (!found && current_value != -1) {
				groupChange(-1);
			} else {
				groupChange(el("group_selector").value);
			}
		},
		null,
		"box",
	);
}

/// <summary>
/// Tests specific connection.
/// </summary>
export function testConnection(p_password = null) {
	var input = JSON.stringify({
		id: v_connections_data.current_id,
		type: el("conn_form_type").value,
		connstring: el("conn_form_connstring").value,
		server: el("conn_form_server").value,
		port: el("conn_form_port").value,
		database: el("conn_form_database").value,
		user: el("conn_form_user").value,
		password: el("conn_form_user_pass").value,
		temp_password: p_password,
		auth_method: authMethodValue(),
		aws: awsIAMRequestData(),
		oauth: oauthRequestData(),
		tunnel: {
			enabled: el("conn_form_use_tunnel").checked,
			server: el("conn_form_ssh_server").value,
			port: el("conn_form_ssh_port").value,
			user: el("conn_form_ssh_user").value,
			password: el("conn_form_ssh_password").value,
			key: el("conn_form_ssh_key").value,
		},
	});

	execAjax(
		"/test_connection/",
		input,
		function (p_return) {
			// This callback only ever runs on the non-error path (see
			// runTestConnection/handleTestConnection in test_connection.go --
			// isError is false exactly when the message is the success
			// message), so there is nothing left to branch on here. Comparing
			// against the literal English success string used to live here;
			// that broke the instant the message became translatable, since a
			// non-English server response would never match it (see
			// go-server/i18n's introduction).
			showAlert(p_return.v_data);
		},
		function (p_return) {
			// A typed password can't fix an IAM token failure (wrong region,
			// missing grant, expired SSO session...) -- just show the error.
			if (authMethodValue()) {
				showAlert(p_return.v_data);
				return;
			}
			showConfirm(
				"",
				function () {
					testConnection(el("txt_test_password_prompt").value);
				},
				null,
				function () {
					// Built as real DOM nodes, not an HTML string — showConfirm's
					// content div only renders plain text (see notification_control.js).
					var v_content_div = el("modal_message_content");
					v_content_div.appendChild(document.createTextNode(p_return.v_data));

					var v_input = document.createElement("input");
					v_input.id = "txt_test_password_prompt";
					v_input.className = "form-control";
					v_input.type = "password";
					v_input.placeholder = t("common.password");
					v_input.style.marginBottom = "20px";
					v_input.style.marginTop = "20px";
					v_input.style.textAlign = "center";
					v_content_div.appendChild(v_input);

					v_input.onkeydown = function () {
						if (/** @type {any} */ (event).keyCode == 13) el("modal_message_ok").click();
						else if (/** @type {any} */ (event).keyCode == 27) el("modal_message_cancel").click();
					};
					v_input.focus();
				},
			);
		},
		"box",
		true,
		true,
	);
}

/**
 * The connection form as a save_connection request body.
 *
 * @param {number} p_id Connection id, -1 for a new one.
 * @param {Record<string, any>} [p_extra] Extra request fields.
 * @returns {string}
 */
function connectionFormPayload(p_id, p_extra = {}) {
	return JSON.stringify({
		id: p_id,
		type: el("conn_form_type").value,
		public: el("conn_form_public").checked,
		environment: el("conn_form_environment").value,
		read_only: el("conn_form_read_only").checked,
		connstring: el("conn_form_connstring").value,
		server: el("conn_form_server").value,
		port: el("conn_form_port").value,
		database: el("conn_form_database").value,
		user: el("conn_form_user").value,
		password: el("conn_form_user_pass").value,
		title: el("conn_form_title").value,
		auth_method: authMethodValue(),
		aws: awsIAMRequestData(),
		oauth: oauthRequestData(),
		tunnel: {
			enabled: el("conn_form_use_tunnel").checked,
			server: el("conn_form_ssh_server").value,
			port: el("conn_form_ssh_port").value,
			user: el("conn_form_ssh_user").value,
			password: el("conn_form_ssh_password").value,
			key: el("conn_form_ssh_key").value,
		},
		...p_extra,
	});
}

/**
 * "Connect without saving": stores the form as a temporary connection (hidden
 * from the Connections list, purged once no tab uses it -- see
 * go-server/connect_url.go) and opens a tab on it.
 */
export function connectWithoutSaving() {
	execAjax(
		"/save_connection/",
		connectionFormPayload(-1, { temporary: true }),
		function (p_return) {
			var v_id = p_return.v_data;
			getDatabaseList(false, function () {
				switchSection("database");
				v_connTabControl.tag.createConnTab(v_id);
			});
		},
		null,
		"box",
	);
}

/**
 * Opens the empty new-connection form pre-filled from a "connect URL" result
 * (go-server/connect_url.go's form).
 *
 * @param {{type: string, server: string, port: string, database: string, user: string, password: string, title: string, connstring: string}} p_form
 */
export function prefillNewConnection(p_form) {
	v_pending_prefill = p_form;
	switchSection("connections");
	// Applied when the list has re-rendered, which resets the detail pane.
	startConnectionManagement();
}

/** @type {Parameters<typeof prefillNewConnection>[0] | null} */
var v_pending_prefill = null;

/** @param {NonNullable<typeof v_pending_prefill>} p_form */
function applyPrefill(p_form) {
	newConnection();
	el("conn_form_type").value = p_form.type;
	el("conn_form_title").value = p_form.title;
	el("conn_form_connstring").value = p_form.connstring;
	el("conn_form_server").value = p_form.server;
	el("conn_form_port").value = p_form.port;
	el("conn_form_database").value = p_form.database;
	el("conn_form_user").value = p_form.user;
	el("conn_form_user_pass").value = p_form.password;
	// Re-evaluates which fields apply to the engine and whether Save/Test/
	// Connect-without-saving can be enabled yet.
	updateModalEditConnectionState({ target: el("conn_form_type") });
}

export function saveConnection() {
	var v_was_new = v_connections_data.current_id === -1;
	var v_saved_id = v_connections_data.current_id;

	var input = connectionFormPayload(v_connections_data.current_id);

	execAjax(
		"/save_connection/",
		input,
		function (p_return) {
			getDatabaseList();
			if (v_was_new) {
				// No id comes back from the server for a freshly created
				// connection, so there's nothing to re-select -- back to the
				// empty state, same as after a delete.
				clearConnectionDetail();
				showConnectionList(false, true);
			} else {
				showConnectionList(false, true, function () {
					reselectConnection(v_saved_id);
				});
			}
		},
		null,
		"box",
	);
}

export function deleteConnection(p_conn_obj) {
	var v_name = p_conn_obj.alias && p_conn_obj.alias !== "" ? p_conn_obj.alias : t("connections.terminal");
	showConfirm(
		t("connections.confirm_delete_connection", { name: v_name }),
		function () {
			var input = JSON.stringify({
				id: p_conn_obj.id,
			});

			execAjax(
				"/delete_connection/",
				input,
				function (p_return) {
					getDatabaseList();
					if (v_connections_data.current_id === p_conn_obj.id) {
						clearConnectionDetail();
					}
					showConnectionList(false, true);
				},
				null,
				"box",
			);
		},
		null,
		null,
		null,
		t("common.delete"),
	);
}

// --- Import connections from .pgpass ----------------------------------
//
// Each concrete (non-wildcard) line in a .pgpass file becomes a saved
// PostgreSQL connection with a bare `postgresql://user@host:port/db`
// connection string and no stored password -- the whole point of
// importing from .pgpass is to keep relying on that file for
// authentication (resolved at connect time, see passwords.js's .pgpass
// block comment) rather than copying passwords into OmniDB's own database,
// multiplying where a password lives. In the desktop app, importing also
// grants standing access to the picked file (see
// wails-app/pgpassimport.go), so the imported connections authenticate
// from it straight away with no further prompt. A line whose resolved
// host/port/database/username already matches an existing connection
// (compared the same way passwords.js's own .pgpass matching does, via
// each connection's v_server/v_port/v_pgpass_database/v_username -- see
// go-server/appdb_database_list.go's resolvePgpassMatchFields for why
// v_pgpass_database and not the general v_database) is skipped rather than
// creating a duplicate.
export function importConnectionsFromPgpass() {
	if (gv_desktopMode) {
		fetch("/pgpass_import/", { method: "POST", headers: jsonPostHeaders() })
			.then(function (p_response) {
				return p_response.json();
			})
			.then(function (p_result) {
				if (p_result.cancelled) return;
				if (p_result.error) {
					showAlert(p_result.error);
					return;
				}
				finishPgpassImport(p_result.entries || []);
			})
			.catch(function (p_err) {
				showAlert(t("connections.pgpass_picker_unreachable", { error: p_err }));
			});
	} else {
		el("connections_pgpass_import_input").click();
	}
}

export function handlePgpassImportFileChosen(e) {
	var v_file = e.target.files ? e.target.files[0] : null;
	// Reset so picking the exact same file again still fires "change".
	e.target.value = "";
	if (!v_file) return;

	var v_reader = new FileReader();
	v_reader.onload = function (p_event) {
		var v_text = /** @type {string} */ (/** @type {FileReader} */ (p_event.target).result);
		var v_entries = parsePgpassText(v_text).filter(function (p_entry) {
			return p_entry.hostname !== "*" && p_entry.port !== "*" && p_entry.database !== "*" && p_entry.username !== "*";
		});
		finishPgpassImport(v_entries);
	};
	v_reader.readAsText(v_file);
}

/**
 * @param {{hostname: string, port: string, database: string, username: string}[]} p_entries
 */
function finishPgpassImport(p_entries) {
	if (p_entries.length === 0) {
		showAlert(t("connections.pgpass_no_usable_entries"));
		return;
	}

	var v_existing = (v_connTabControl.tag.connections || []).filter(function (c) {
		return c.v_db_type === "postgresql";
	});

	/**
	 * @param {{hostname: string, port: string, database: string, username: string}} p_entry
	 * @param {{hostname: string, port: string, database: string, username: string}[]} p_already_queued
	 */
	function matchesExisting(p_entry, p_already_queued) {
		function isSameConnection(p_server, p_port, p_database, p_username) {
			return (
				p_server === p_entry.hostname &&
				p_port === p_entry.port &&
				p_database === p_entry.database &&
				p_username === p_entry.username
			);
		}
		for (var i = 0; i < v_existing.length; i++) {
			var v_conn = v_existing[i];
			if (isSameConnection(v_conn.v_server, v_conn.v_port, v_conn.v_pgpass_database, v_conn.v_username)) return true;
		}
		for (var j = 0; j < p_already_queued.length; j++) {
			var v_queued = p_already_queued[j];
			if (isSameConnection(v_queued.hostname, v_queued.port, v_queued.database, v_queued.username)) return true;
		}
		return false;
	}

	/** @type {{hostname: string, port: string, database: string, username: string}[]} */
	var v_to_import = [];
	for (var i = 0; i < p_entries.length; i++) {
		if (!matchesExisting(p_entries[i], v_to_import)) v_to_import.push(p_entries[i]);
	}

	var v_skipped = p_entries.length - v_to_import.length;
	if (v_to_import.length === 0) {
		showAlert(t("connections.pgpass_no_new_connections"));
		return;
	}

	importPgpassEntriesSequentially(v_to_import, 0, 0, v_skipped);
}

// Saved one at a time rather than in parallel -- concurrent /save_connection/
// calls have been observed to trip SQLITE_BUSY against OmniDB's own app
// database, which a bulk import (every line of a real .pgpass file, all at
// once) would hit far more reliably than the occasional double-click a
// single save button risks.
/**
 * @param {{hostname: string, port: string, database: string, username: string}[]} p_entries
 * @param {number} p_index
 * @param {number} p_failed
 * @param {number} p_skipped
 */
function importPgpassEntriesSequentially(p_entries, p_index, p_failed, p_skipped) {
	if (p_index >= p_entries.length) {
		getDatabaseList();
		showConnectionList(false, true);
		var v_imported = p_entries.length - p_failed;
		var v_message = tn("connections.pgpass_imported", v_imported);
		if (p_skipped > 0) v_message += " " + tn("connections.pgpass_skipped", p_skipped);
		if (p_failed > 0) v_message += " " + tn("connections.pgpass_failed", p_failed);
		showAlert(v_message);
		return;
	}

	var v_entry = p_entries[p_index];
	var v_connstring =
		"postgresql://" +
		encodeURIComponent(v_entry.username) +
		"@" +
		v_entry.hostname +
		":" +
		v_entry.port +
		"/" +
		encodeURIComponent(v_entry.database);

	execAjax(
		"/save_connection/",
		JSON.stringify({
			id: -1,
			type: "postgresql",
			public: false,
			environment: "",
			connstring: v_connstring,
			server: "",
			port: "",
			database: "",
			user: "",
			password: "",
			title: v_entry.username + "@" + v_entry.hostname + "/" + v_entry.database,
			tunnel: { enabled: false, server: "", port: "", user: "", password: "", key: "" },
		}),
		function () {
			importPgpassEntriesSequentially(p_entries, p_index + 1, p_failed, p_skipped);
		},
		function () {
			importPgpassEntriesSequentially(p_entries, p_index + 1, p_failed + 1, p_skipped);
		},
		"box",
		false,
	);
}

// The technology list itself (v_connections_data.technologies) comes from
// OmniDB_app_technology's raw `name` column -- lowercase, connection-string
// style identifiers (see appDBBootstrapTechnologies in appdb_bootstrap.go).
// Those are what's stored/sent to the backend and what drives the
// `node-<technology>` icon classes, so they stay as option values; only the
// visible label goes through this map for a properly capitalized name.
var TECHNOLOGY_DISPLAY_NAMES = {
	postgresql: "PostgreSQL",
	mysql: "MySQL",
	mariadb: "MariaDB",
	oracle: "Oracle",
	mssql: "MS SQL Server",
	sqlite: "SQLite",
	firebird: "Firebird",
	get terminal() {
		return t("connections.terminal");
	},
};

// Purely a client-side presentation tag -- the server stores and returns
// whatever string conn_form_environment last held (see appdb_connections.go's
// Environment field doc), so this is also the whitelist: an unrecognized
// value (e.g. from a public connection saved by an older client, or one that
// only ever set it to "") simply renders no dot/accent, never a raw,
// unescaped string. Exported so the open-tab modules (outer_connection_tab.js,
// outer_terminal_tab.js) can look up the same tabClass without duplicating
// the color choices.
export var ENVIRONMENT_META = {
	production: {
		get label() { return t("connections.environment_production"); },
		dotClass: "omnidb__env-dot--production", tabClass: "omnidb__tab--env-production",
	},
	uat: {
		get label() { return t("connections.environment_uat"); },
		dotClass: "omnidb__env-dot--uat", tabClass: "omnidb__tab--env-uat",
	},
	development: {
		get label() { return t("connections.environment_development"); },
		dotClass: "omnidb__env-dot--development", tabClass: "omnidb__tab--env-development",
	},
	archive: {
		get label() { return t("connections.environment_archive"); },
		dotClass: "omnidb__env-dot--archive", tabClass: "omnidb__tab--env-archive",
	},
};

// No "Select Type" placeholder option: newConnection() always preselects
// postgresql and editConnection() always sets the saved connection's real
// technology, so the select never actually needs an empty/unset state.
// technologySortRank pins postgresql first and terminal last -- everything
// else (mysql/mariadb/oracle/mssql/sqlite/...) sorts alphabetically by its
// own display name instead, so a newly added engine slots in without this
// list needing to know its name ahead of time.
function technologySortRank(v_tech) {
	if (v_tech === "postgresql") return 0;
	if (v_tech === "terminal") return 2;
	return 1;
}

export function adjustTechSelector() {
	var select = el("conn_form_type");
	select.innerHTML = "";
	var v_sorted = v_connections_data.technologies.slice().sort(function (a, b) {
		var v_rank_a = technologySortRank(a);
		var v_rank_b = technologySortRank(b);
		if (v_rank_a !== v_rank_b) return v_rank_a - v_rank_b;
		var v_name_a = TECHNOLOGY_DISPLAY_NAMES[a] || a;
		var v_name_b = TECHNOLOGY_DISPLAY_NAMES[b] || b;
		return v_name_a.localeCompare(v_name_b);
	});
	for (var i = 0; i < v_sorted.length; i++) {
		var v_tech = v_sorted[i];
		var option = document.createElement("option");
		option.value = v_tech;
		option.textContent = TECHNOLOGY_DISPLAY_NAMES[v_tech] || v_tech;
		select.appendChild(option);
	}
}

/**
 * Shows the detail pane -- either a saved connection's own form (populated
 * by editConnection) or a blank one for a connection that doesn't exist yet
 * (newConnection). Connect/Delete only make sense once the connection has
 * actually been saved, so newConnection hides them.
 *
 * @param {any} p_conn_obj
 * @param {boolean} p_is_new
 */
function showConnectionDetail(p_conn_obj, p_is_new) {
	el("omnidb__connections__detail_empty").style.display = "none";
	el("omnidb__connections__detail_form").classList.add("omnidb__connections__detail-form--active");

	el("conn_detail_icon").innerHTML =
		p_is_new
			? '<i class="fas fa-plug"></i>'
			: p_conn_obj.technology === "terminal"
				? '<i class="fas fa-terminal"></i>'
				: '<i class="technology-icon node-' + escapeHtml(p_conn_obj.technology) + '"></i>';

	el("conn_form_button_connect").style.display = p_is_new ? "none" : "";
	el("conn_form_button_connect_once").style.display = p_is_new ? "" : "none";

	updateDeleteButtonState(p_conn_obj);
	updateConnectionSelectionHighlight();
}

// The "-" half of the sidebar's add/remove control (see workspace.html) acts
// on whatever connection is currently loaded, same as Connect/Save -- there's
// nothing to delete for a brand new, unsaved one, and locked connections
// can't be deleted at all (see the "locked" flag from get_connections).
function updateDeleteButtonState(p_conn_obj) {
	var v_btn = el("button_delete_connection");
	if (!p_conn_obj || p_conn_obj.locked === true) {
		v_btn.setAttribute("disabled", "disabled");
	} else {
		v_btn.removeAttribute("disabled");
	}
}

function clearConnectionDetail() {
	v_connections_data.current_id = -1;
	v_connections_data.current_obj = null;
	el("omnidb__connections__detail_form").classList.remove("omnidb__connections__detail-form--active");
	el("omnidb__connections__detail_empty").style.display = "";
	updateDeleteButtonState(null);
	updateConnectionSelectionHighlight();
}

function updateConnectionSelectionHighlight() {
	if (!v_connections_data.list_items) return;
	for (var i = 0; i < v_connections_data.list_items.length; i++) {
		var v_item = v_connections_data.list_items[i];
		v_item.item_div.classList.toggle(
			"omnidb__connections__list-item--selected",
			v_connections_data.current_id !== -1 && v_item.data.id === v_connections_data.current_id,
		);
	}
}

function reselectConnection(p_id) {
	for (var i = 0; i < v_connections_data.list_items.length; i++) {
		if (v_connections_data.list_items[i].data.id === p_id) {
			editConnection(v_connections_data.list_items[i].data);
			return;
		}
	}
	clearConnectionDetail();
}

export function editConnection(p_conn_obj) {
	v_connections_data.current_id = p_conn_obj.id;
	v_connections_data.current_obj = p_conn_obj;
	adjustTechSelector();

	el("conn_form_type").value = p_conn_obj.technology;
	el("conn_form_title").value = p_conn_obj.alias;
	el("conn_form_environment").value = p_conn_obj.environment || "";
	el("conn_form_read_only").checked = !!p_conn_obj.read_only;
	el("conn_form_connstring").value = p_conn_obj.conn_string;
	el("conn_form_server").value = p_conn_obj.server;
	el("conn_form_port").value = p_conn_obj.port;
	el("conn_form_database").value = p_conn_obj.service;
	el("conn_form_user").value = p_conn_obj.user;
	el("conn_form_user_pass").value = "";
	el("conn_form_use_tunnel").checked = p_conn_obj.tunnel.enabled;
	el("conn_form_ssh_server").value = p_conn_obj.tunnel.server;
	el("conn_form_ssh_port").value = p_conn_obj.tunnel.port;
	el("conn_form_ssh_user").value = p_conn_obj.tunnel.user;
	el("conn_form_ssh_password").value = "";
	el("conn_form_ssh_key").value = "";
	el("conn_form_public").checked = p_conn_obj.public;
	var v_aws = p_conn_obj.aws || {};
	el("conn_form_use_aws_iam").checked = p_conn_obj.auth_method === "aws_iam";
	el("conn_form_aws_credentials").value = v_aws.access_key_id ? "access_key" : "profile";
	el("conn_form_aws_region").value = v_aws.region || "";
	el("conn_form_aws_profile").value = v_aws.profile || "";
	el("conn_form_aws_access_key_id").value = v_aws.access_key_id || "";
	el("conn_form_aws_secret_access_key").value = "";
	setStoredSecretIcon("conn_form_aws_secret_access_key", !!v_aws.secret);
	var v_oauth = p_conn_obj.oauth || {};
	el("conn_form_use_oauth").checked = p_conn_obj.auth_method === "oauth";
	el("conn_form_oauth_preset").value = v_oauth.preset || "custom";
	el("conn_form_oauth_mode").value = v_oauth.mode || "command";
	el("conn_form_oauth_delivery").value = v_oauth.delivery || "oauthbearer";
	el("conn_form_oauth_command").value = v_oauth.command || "";
	el("conn_form_oauth_token_url").value = v_oauth.token_url || "";
	el("conn_form_oauth_client_id").value = v_oauth.client_id || "";
	el("conn_form_oauth_scope").value = v_oauth.scope || "";
	el("conn_form_oauth_secret").value = "";
	setStoredSecretIcon("conn_form_oauth_secret", !!v_oauth.secret);

	let v_enable_list = [];
	let v_disable_list = [];

	if (p_conn_obj.password && p_conn_obj.password !== null && p_conn_obj.password !== "") {
		if (!el("conn_form_user_pass_check_icon")) {
			el("conn_form_user_pass").previousElementSibling.insertAdjacentHTML(
				"beforeend",
				'<i id="conn_form_user_pass_check_icon" class="fas fa-check text-success ms-2"></i>',
			);
		}
	} else {
		el("conn_form_user_pass_check_icon")?.remove();
	}

	if (p_conn_obj.tunnel.password && p_conn_obj.tunnel.password !== null && p_conn_obj.tunnel.password !== "") {
		if (!el("conn_form_ssh_password_check_icon")) {
			el("conn_form_ssh_password").previousElementSibling.insertAdjacentHTML(
				"beforeend",
				'<i id="conn_form_ssh_password_check_icon" class="fas fa-check text-success ms-2"></i>',
			);
		}
	} else {
		el("conn_form_ssh_password_check_icon")?.remove();
	}

	if (p_conn_obj.tunnel.key && p_conn_obj.tunnel.key !== null && p_conn_obj.tunnel.key !== "") {
		if (!el("conn_form_ssh_key_check_icon")) {
			el("conn_form_ssh_key").previousElementSibling.insertAdjacentHTML(
				"beforeend",
				'<i id="conn_form_ssh_key_check_icon" class="fas fa-check text-success ms-2"></i>',
			);
		}
	} else {
		el("conn_form_ssh_key_check_icon")?.remove();
	}

	if (p_conn_obj.technology === "terminal") {
		v_disable_list = [
			"conn_form_connstring",
			"conn_form_server",
			"conn_form_port",
			"conn_form_database",
			"conn_form_user",
			"conn_form_user_pass",
		];
		v_enable_list = [
			"conn_form_ssh_server",
			"conn_form_ssh_port",
			"conn_form_ssh_user",
			"conn_form_ssh_password",
			"conn_form_ssh_key",
			"conn_form_ssh_key_input",
		];
		el("conn_form_use_tunnel").checked = true;
		el("conn_form_use_tunnel").setAttribute("disabled", true);
	} else if (p_conn_obj.technology === "sqlite") {
		v_disable_list = ["conn_form_connstring", "conn_form_server", "conn_form_port", "conn_form_user", "conn_form_user_pass"];
		v_enable_list = ["conn_form_database"];
		if (p_conn_obj.tunnel.enabled) {
			v_enable_list = v_enable_list.concat([
				"conn_form_ssh_server",
				"conn_form_ssh_port",
				"conn_form_ssh_user",
				"conn_form_ssh_password",
				"conn_form_ssh_key",
				"conn_form_ssh_key_input",
			]);
		} else {
			v_disable_list = v_disable_list.concat([
				"conn_form_ssh_server",
				"conn_form_ssh_port",
				"conn_form_ssh_user",
				"conn_form_ssh_password",
				"conn_form_ssh_key",
				"conn_form_ssh_key_input",
			]);
		}
	} else {
		// Has connection string.
		if (p_conn_obj.conn_string.trim() !== "" && p_conn_obj.conn_string.trim() !== null) {
			v_disable_list = ["conn_form_server", "conn_form_port", "conn_form_database", "conn_form_user", "conn_form_user_pass"];
			v_enable_list = ["conn_form_connstring"];
		}
		// Has server config per input.
		else if (p_conn_obj.server.trim() !== "" && p_conn_obj.server.trim() !== null) {
			v_disable_list = ["conn_form_connstring"];
			v_enable_list = ["conn_form_server", "conn_form_port", "conn_form_database", "conn_form_user", "conn_form_user_pass"];
		}
		if (p_conn_obj.tunnel.enabled) {
			v_enable_list = v_enable_list.concat([
				"conn_form_ssh_server",
				"conn_form_ssh_port",
				"conn_form_ssh_user",
				"conn_form_ssh_password",
				"conn_form_ssh_key",
				"conn_form_ssh_key_input",
			]);
		} else {
			v_disable_list = v_disable_list.concat([
				"conn_form_ssh_server",
				"conn_form_ssh_port",
				"conn_form_ssh_user",
				"conn_form_ssh_password",
				"conn_form_ssh_key",
				"conn_form_ssh_key_input",
			]);
		}
	}

	// Updating the fields.
	updateModalEditConnectionFields(v_disable_list, v_enable_list);
	updateAWSIAMFields();
	updateOAuthFields();

	showConnectionDetail(p_conn_obj, false);
}

export function newConnection() {
	v_connections_data.current_id = -1;
	v_connections_data.current_obj = null;
	adjustTechSelector();

	el("conn_form_button_test_connection").setAttribute("disabled", true);
	el("conn_form_button_save_connection").setAttribute("disabled", true);
	el("conn_form_button_connect_once").setAttribute("disabled", true);
	el("conn_form_type").value = "postgresql";
	el("conn_form_title").value = "";
	el("conn_form_environment").value = "";
	el("conn_form_read_only").checked = false;
	el("conn_form_public").checked = false;
	el("conn_form_connstring").value = "";
	el("conn_form_server").value = "";
	el("conn_form_port").value = "";
	el("conn_form_database").value = "";
	el("conn_form_user").value = "";
	el("conn_form_user_pass").value = "";
	el("conn_form_use_tunnel").checked = false;
	el("conn_form_ssh_server").value = "";
	el("conn_form_ssh_port").value = "22";
	el("conn_form_ssh_user").value = "";
	el("conn_form_ssh_password").value = "";
	el("conn_form_ssh_key").value = "";
	el("conn_form_ssh_key_input").value = null;
	el("conn_form_ssh_key_input_label").textContent = t("connections.click_to_select");
	el("conn_form_use_aws_iam").checked = false;
	el("conn_form_aws_credentials").value = "profile";
	el("conn_form_aws_region").value = "";
	el("conn_form_aws_profile").value = "";
	el("conn_form_aws_access_key_id").value = "";
	el("conn_form_aws_secret_access_key").value = "";
	setStoredSecretIcon("conn_form_aws_secret_access_key", false);
	el("conn_form_use_oauth").checked = false;
	applyOAuthPreset("custom");
	el("conn_form_oauth_secret").value = "";
	setStoredSecretIcon("conn_form_oauth_secret", false);

	el("conn_form_user_pass_check_icon")?.remove();
	el("conn_form_ssh_password_check_icon")?.remove();
	el("conn_form_ssh_key_check_icon")?.remove();

	// Enables/disables the right fields for the default "postgresql" type and
	// marks the still-empty required ones -- same as if the user had just
	// picked it from the Connection Type select themselves.
	updateModalEditConnectionState({ target: el("conn_form_type") });

	showConnectionDetail(null, true);
}

export function selectConnection(p_conn_obj) {
	switchSection("database");
	if (p_conn_obj.technology === "terminal") {
		v_connTabControl.tag.createOuterTerminalTab(
			p_conn_obj.id,
			p_conn_obj.alias,
			p_conn_obj.tunnel.user + "@" + p_conn_obj.tunnel.server + ":" + p_conn_obj.tunnel.port,
			p_conn_obj.environment,
		);
	} else {
		v_connTabControl.tag.createConnTab(p_conn_obj.id);
	}
}

// Wired to the detail pane's Connect/Delete buttons, which act on whichever
// connection is currently loaded into the form (v_connections_data.current_obj)
// rather than taking one as an argument -- see workspace.html.
export function connectSelectedConnection() {
	if (v_connections_data.current_obj) selectConnection(v_connections_data.current_obj);
}

export function deleteSelectedConnection() {
	if (v_connections_data.current_obj) deleteConnection(v_connections_data.current_obj);
}

export function toggleConnectionsPublic() {
	updateConnectionsTitleInfo();
	var v_public = el("conn_list_public").checked;
	if (v_public) {
		v_connections_data.show_public = true;
		document.querySelectorAll(".omnidb__connections__list-item--public").forEach((v_item_el) => {
			v_item_el.classList.remove("d-none");
			v_item_el.classList.add("show");
		});
	} else {
		v_connections_data.show_public = false;
		for (let i = 0; i < v_connections_data.list_items.length; i++) {
			v_conn_div = v_connections_data.list_items[i].item_div;
			v_conn_obj = v_connections_data.list_items[i].data;
			if (v_conn_obj.public) {
				if (!v_conn_obj.is_mine) {
					v_conn_div.classList.remove("show");
					v_conn_div.classList.add("d-none");
				}
			}
		}
	}
}

/**
 * ## updateModalEditConnectionState
 * @desc Constructs a set of string arrays containing connection inputs that should be validated, enabled and disabled.
 * These arrays are constructed based on a set of rules, ex:
 * - conn_form_type as 'Terminal' makes:
 * 	- required: 'conn_form_server', 'conn_form_port', 'conn_form_database'
 *  - enabled: 'conn_form_ssh_server', 'conn_form_ssh_port', 'conn_form_ssh_database', 'conn_form_ssh_password', 'conn_form_ssh_key', 'conn_form_ssh_key_input'
 *  - disabled: 'conn_form_server', 'conn_form_port', 'conn_form_database', 'conn_form_password', 'conn_form_key', 'conn_form_ssh_input'
 *
 * @param  {Object} e Event.
 */
export function updateModalEditConnectionState(e) {
	let v_e_target = e.target;
	let v_e_target_id = v_e_target.getAttribute("id");
	let v_e_value = e.target.value;
	// IDs of elements that should be disabled.
	let v_disable_list = [];
	// IDs of elements that should be enabled.
	let v_enable_list = [];
	// IDs of elements that should be required.
	let v_form_cases = ["conn_form_type"];
	let v_technology = el("conn_form_type").value;
	let v_allow_tunnel = el("conn_form_use_tunnel").checked;
	let v_use_connection_string = el("conn_form_connstring").value;
	let v_has_ssh_key_file = el("conn_form_ssh_key_input").value;

	// Case where technology is terminal.
	if (v_technology === "terminal") {
		v_allow_tunnel = true;
		el("conn_form_use_tunnel").checked = true;
		el("conn_form_use_tunnel").setAttribute("disabled", true);
	} else {
		el("conn_form_use_tunnel").removeAttribute("disabled");
	}

	// Checking connection string.
	if (typeof v_use_connection_string === "string") {
		v_use_connection_string = v_use_connection_string.trim();
	}
	// Case where technology is terminal.
	if (v_technology === "terminal") {
		v_disable_list.push("conn_form_connstring");
		v_disable_list.push("conn_form_server");
		v_disable_list.push("conn_form_port");
		v_disable_list.push("conn_form_database");
		v_disable_list.push("conn_form_user");
		v_disable_list.push("conn_form_user_pass");
	}
	// Case where technology is sqlite.
	else if (v_technology === "sqlite") {
		// Disabled fields
		v_disable_list.push("conn_form_connstring");
		v_disable_list.push("conn_form_server");
		v_disable_list.push("conn_form_port");
		v_disable_list.push("conn_form_user");
		v_disable_list.push("conn_form_user_pass");
		// Enabled fields
		v_enable_list.push("conn_form_database");
		// Form cases will check for database.
		v_form_cases.push("conn_form_database");
	}
	// Case where connection string has value.
	else if (v_use_connection_string !== "" && v_use_connection_string !== null) {
		v_disable_list.push("conn_form_server");
		v_disable_list.push("conn_form_port");
		v_disable_list.push("conn_form_database");
		v_disable_list.push("conn_form_user");
		v_disable_list.push("conn_form_user_pass");
		// Form cases will check the connection string.
		v_form_cases.push("conn_form_connstring");
	}
	// Case where connection string is empty.
	else {
		v_enable_list.push("conn_form_server");
		v_enable_list.push("conn_form_port");
		v_enable_list.push("conn_form_database");
		v_enable_list.push("conn_form_user");
		v_enable_list.push("conn_form_user_pass");
		// Form cases will check for single connection inputs, except password.
		v_form_cases.push("conn_form_server");
		v_form_cases.push("conn_form_port");
		v_form_cases.push("conn_form_database");
		v_form_cases.push("conn_form_user");

		let v_block_conn_string = false;
		let v_check_inputs = [
			"conn_form_server",
			"conn_form_port",
			"conn_form_database",
			"conn_form_user",
			"conn_form_user_pass",
		];
		let v_check_inputs_empty = true;
		for (let i = 0; i < v_check_inputs.length; i++) {
			var v_check_input_value = el(v_check_inputs[i]).value;
			if (typeof v_check_input_value === "string") {
				v_check_input_value = v_check_input_value.trim();
			}
			if (v_check_input_value !== "" && v_check_input_value !== null) {
				v_check_inputs_empty = false;
			}
		}
		// Case where at least one server single input is being type.
		if (!v_check_inputs_empty) {
			v_block_conn_string = true;
		}
		if (v_block_conn_string) {
			v_disable_list.push("conn_form_connstring");
		}
		// Case where connection string is avaiable.
		else {
			v_enable_list.push("conn_form_connstring");
			// Form cases will check the connection string.
			v_form_cases.push("conn_form_connstring");
		}
	}

	if (v_allow_tunnel) {
		v_enable_list.push("conn_form_ssh_server");
		v_enable_list.push("conn_form_ssh_port");
		v_enable_list.push("conn_form_ssh_user");
		v_enable_list.push("conn_form_ssh_password");
		v_enable_list.push("conn_form_ssh_key");
		v_enable_list.push("conn_form_ssh_key_input");
		v_form_cases.push("conn_form_ssh_server");
		v_form_cases.push("conn_form_ssh_port");
		v_form_cases.push("conn_form_ssh_user");
	} else {
		v_disable_list.push("conn_form_ssh_server");
		v_disable_list.push("conn_form_ssh_port");
		v_disable_list.push("conn_form_ssh_user");
		v_disable_list.push("conn_form_ssh_password");
		v_disable_list.push("conn_form_ssh_key");
		v_disable_list.push("conn_form_ssh_key_input");
	}

	if (v_e_target_id === "conn_form_type") {
		// Case where the user picked a terminal needs to lock all server config inputs.
		if (v_e_value === "terminal") {
			v_disable_list = [
				"conn_form_connstring",
				"conn_form_server",
				"conn_form_port",
				"conn_form_database",
				"conn_form_user",
				"conn_form_user_pass",
			];
			v_enable_list = [
				"conn_form_ssh_server",
				"conn_form_ssh_port",
				"conn_form_ssh_user",
				"conn_form_ssh_password",
				"conn_form_ssh_key",
				"conn_form_ssh_key_input",
			];
			el("conn_form_use_tunnel").checked = true;
			el("conn_form_use_tunnel").setAttribute("disabled", true);
			v_form_cases.push("conn_form_ssh_server");
			v_form_cases.push("conn_form_ssh_port");
			v_form_cases.push("conn_form_ssh_user");
		}
	}

	// Updating the fields.
	updateModalEditConnectionFields(v_disable_list, v_enable_list, v_form_cases);
	updateAWSIAMFields();
	updateOAuthFields();
}

// --- AWS IAM database authentication ----------------------------------------
//
// The form's "Use AWS IAM authentication" card (workspace.html), for the
// engines Amazon RDS supports it on. With it on, OmniDB signs a short-lived
// token per new connection instead of sending a password (see
// go-server/aws_iam_auth.go), so the password field is disabled. Credentials
// come either from an AWS profile -- resolved by the desktop shell in the
// desktop app, which in the macOS sandbox first needs the ~/.aws folder
// granted once (wails-app/awsiam.go) -- or from an access key pair stored
// with the connection.

const AWS_IAM_TECHNOLOGIES = ["postgresql", "mysql", "mariadb"];

/** @returns {string} "aws_iam" when the form's IAM card is in effect, else "". */
function awsIAMAuthMethod() {
	return AWS_IAM_TECHNOLOGIES.includes(el("conn_form_type").value) && el("conn_form_use_aws_iam").checked
		? "aws_iam"
		: "";
}

function awsIAMRequestData() {
	var v_access_key = el("conn_form_aws_credentials").value === "access_key";
	return {
		region: el("conn_form_aws_region").value.trim(),
		profile: v_access_key ? "" : el("conn_form_aws_profile").value.trim(),
		access_key_id: v_access_key ? el("conn_form_aws_access_key_id").value.trim() : "",
		secret_access_key: v_access_key ? el("conn_form_aws_secret_access_key").value : "",
	};
}

// --- OAuth / access-token authentication ------------------------------------
//
// The form's "Use OAuth / access token authentication" card (PostgreSQL
// only). A token is obtained per new connection -- from a command, a stored
// token, or the OAuth client credentials grant -- and sent either through
// PostgreSQL 18's OAUTHBEARER mechanism or as the password (Azure, Cloud SQL).
// See go-server/oauth_auth.go. The presets only fill the fields in.

/** @type {Record<string, {mode: string, delivery: string, command: string, token_url: string, scope: string}>} */
const OAUTH_PRESETS = {
	custom: { mode: "command", delivery: "oauthbearer", command: "", token_url: "", scope: "" },
	azure_cli: {
		mode: "command",
		delivery: "password",
		command: "az account get-access-token --resource-type oss-rdbms --query accessToken --output tsv",
		token_url: "",
		scope: "",
	},
	azure_sp: {
		mode: "client_credentials",
		delivery: "password",
		command: "",
		token_url: "https://login.microsoftonline.com/<tenant-id>/oauth2/v2.0/token",
		scope: "https://ossrdbms-aad.database.windows.net/.default",
	},
	gcp_cli: {
		mode: "command",
		delivery: "password",
		command: "gcloud auth print-access-token",
		token_url: "",
		scope: "",
	},
};

/** @returns {string} "oauth" when the form's OAuth card is in effect. */
function oauthAuthMethod() {
	return el("conn_form_type").value === "postgresql" && el("conn_form_use_oauth").checked ? "oauth" : "";
}

/** @returns {string} the auth_method to save/test with: "oauth", "aws_iam" or "". */
function authMethodValue() {
	return oauthAuthMethod() || awsIAMAuthMethod();
}

function oauthRequestData() {
	var v_mode = el("conn_form_oauth_mode").value;
	var v_cc = v_mode === "client_credentials";
	return {
		preset: el("conn_form_oauth_preset").value,
		mode: v_mode,
		delivery: el("conn_form_oauth_delivery").value,
		command: v_mode === "command" ? el("conn_form_oauth_command").value.trim() : "",
		token_url: v_cc ? el("conn_form_oauth_token_url").value.trim() : "",
		client_id: v_cc ? el("conn_form_oauth_client_id").value.trim() : "",
		scope: v_cc ? el("conn_form_oauth_scope").value.trim() : "",
		secret: v_mode === "command" ? "" : el("conn_form_oauth_secret").value,
	};
}

/** @param {string} p_preset */
export function applyOAuthPreset(p_preset) {
	var v_preset = OAUTH_PRESETS[p_preset] || OAUTH_PRESETS.custom;
	el("conn_form_oauth_preset").value = OAUTH_PRESETS[p_preset] ? p_preset : "custom";
	el("conn_form_oauth_mode").value = v_preset.mode;
	el("conn_form_oauth_delivery").value = v_preset.delivery;
	el("conn_form_oauth_command").value = v_preset.command;
	el("conn_form_oauth_token_url").value = v_preset.token_url;
	el("conn_form_oauth_client_id").value = "";
	el("conn_form_oauth_scope").value = v_preset.scope;
}

/** Choosing a preset overwrites the fields it covers; editing them afterwards makes it "Custom". */
export function oauthPresetChanged() {
	applyOAuthPreset(el("conn_form_oauth_preset").value);
	updateOAuthFields();
}

/**
 * Applies the OAuth card's state on top of what updateModalEditConnectionState
 * / editConnection decided for the rest of the form -- the same disable-don't-
 * clear approach as updateAWSIAMFields. OAuth and AWS IAM are exclusive.
 * @param {Event|string} [p_changed] id of the checkbox the user just toggled, if any
 */
export function updateOAuthFields(p_changed) {
	var v_supported = el("conn_form_type").value === "postgresql";
	el("conn_form_oauth_card").style.display = v_supported ? "" : "none";
	if (p_changed === "oauth" && el("conn_form_use_oauth").checked) {
		el("conn_form_use_aws_iam").checked = false;
		updateAWSIAMFields();
	}
	var v_on = v_supported && el("conn_form_use_oauth").checked;
	var v_mode = el("conn_form_oauth_mode").value;

	el("conn_form_oauth_command_row").style.display = v_mode === "command" ? "" : "none";
	el("conn_form_oauth_cc_row").style.display = v_mode === "client_credentials" ? "" : "none";
	el("conn_form_oauth_secret_row").style.display = v_mode === "command" ? "none" : "";
	el("conn_form_oauth_secret_label").textContent =
		v_mode === "token" ? t("connections.oauth_token") : t("connections.oauth_client_secret");
	for (const v_id of [
		"conn_form_oauth_preset",
		"conn_form_oauth_mode",
		"conn_form_oauth_delivery",
		"conn_form_oauth_command",
		"conn_form_oauth_token_url",
		"conn_form_oauth_client_id",
		"conn_form_oauth_scope",
		"conn_form_oauth_secret",
	]) {
		if (v_on) el(v_id).removeAttribute("disabled");
		else el(v_id).setAttribute("disabled", true);
	}

	if (v_on) {
		var v_pass = el("conn_form_user_pass");
		v_pass.value = "";
		v_pass.setAttribute("disabled", true);
		v_pass.setAttribute("readonly", true);
	}
}

/**
 * Shows/hides the "already stored" check mark next to a secret field's label,
 * same as the password/SSH ones in editConnection.
 * @param {string} p_input_id
 * @param {boolean} p_stored
 */
function setStoredSecretIcon(p_input_id, p_stored) {
	var v_icon_id = p_input_id + "_check_icon";
	if (!p_stored) {
		el(v_icon_id)?.remove();
	} else if (!el(v_icon_id)) {
		el(p_input_id).previousElementSibling.insertAdjacentHTML(
			"beforeend",
			'<i id="' + v_icon_id + '" class="fas fa-check text-success ms-2"></i>',
		);
	}
}

/**
 * Applies the IAM card's state on top of whatever updateModalEditConnectionState
 * / editConnection just decided for the rest of the form. Disables rather than
 * clears: switching IAM off and on again shouldn't lose what was typed.
 */
export function updateAWSIAMFields() {
	if (el("conn_form_use_aws_iam").checked && el("conn_form_use_oauth").checked && el("conn_form_type").value === "postgresql") {
		// Exclusive with OAuth; whichever was ticked last (updateOAuthFields
		// unticks AWS itself when OAuth is the newer choice) wins.
		el("conn_form_use_oauth").checked = false;
	}
	var v_supported = AWS_IAM_TECHNOLOGIES.includes(el("conn_form_type").value);
	el("conn_form_aws_card").style.display = v_supported ? "" : "none";
	var v_on = v_supported && el("conn_form_use_aws_iam").checked;
	var v_access_key = el("conn_form_aws_credentials").value === "access_key";

	el("conn_form_aws_profile_row").style.display = v_access_key ? "none" : "";
	el("conn_form_aws_key_row").style.display = v_access_key ? "" : "none";
	for (const [v_id, v_enabled] of [
		["conn_form_aws_credentials", v_on],
		["conn_form_aws_region", v_on],
		["conn_form_aws_profile", v_on && !v_access_key],
		["conn_form_aws_access_key_id", v_on && v_access_key],
		["conn_form_aws_secret_access_key", v_on && v_access_key],
	]) {
		if (v_enabled) el(v_id).removeAttribute("disabled");
		else el(v_id).setAttribute("disabled", true);
	}

	if (v_on) {
		var v_pass = el("conn_form_user_pass");
		v_pass.value = "";
		v_pass.setAttribute("disabled", true);
		v_pass.setAttribute("readonly", true);
		// An access key pair needs its id; without one the server would
		// quietly fall back to profile credentials.
		if (v_access_key && el("conn_form_aws_access_key_id").value.trim() === "") {
			el("conn_form_button_test_connection").setAttribute("disabled", true);
			el("conn_form_button_save_connection").setAttribute("disabled", true);
			el("conn_form_button_connect_once").setAttribute("disabled", true);
		}
	}
	refreshAWSConfigGrantRow(v_on && !v_access_key);
}

// /aws_config_status/'s answer, fetched once per page load -- the grant only
// changes through this form's own button, which updates it.
/** @type {{needed: boolean, granted: boolean, path: string}|null} */
var v_aws_config_status = null;
var v_aws_config_status_pending = false;

/**
 * Shows the "Allow access to ~/.aws" row only where it can matter: the
 * desktop app, profile credentials, and a shell that reports either a missing
 * grant (macOS sandbox) or an existing one the user may want to change.
 * @param {boolean} p_relevant
 */
function refreshAWSConfigGrantRow(p_relevant) {
	var v_row = el("conn_form_aws_grant_row");
	if (!p_relevant || !gv_desktopMode) {
		v_row.style.display = "none";
		return;
	}
	if (v_aws_config_status === null) {
		v_row.style.display = "none";
		if (v_aws_config_status_pending) return;
		v_aws_config_status_pending = true;
		fetch("/aws_config_status/", { method: "POST", headers: jsonPostHeaders(), body: "{}" })
			.then(function (p_response) {
				return p_response.json();
			})
			.then(function (p_result) {
				if (!p_result.error) v_aws_config_status = p_result;
			})
			.catch(function () {})
			.finally(function () {
				v_aws_config_status_pending = false;
				if (v_aws_config_status) updateAWSIAMFields();
			});
		return;
	}
	if (!v_aws_config_status.needed && !v_aws_config_status.granted) {
		v_row.style.display = "none";
		return;
	}
	v_row.style.display = "";
	if (v_aws_config_status.needed) {
		el("conn_form_aws_grant_text").textContent = t("connections.aws_grant_needed");
		el("conn_form_aws_grant_button").textContent = t("connections.aws_grant_button");
	} else {
		el("conn_form_aws_grant_text").textContent = t("connections.aws_granted", { path: v_aws_config_status.path });
		el("conn_form_aws_grant_button").textContent = t("connections.aws_grant_change");
	}
}

export function grantAWSConfigAccess() {
	fetch("/aws_config_grant/", { method: "POST", headers: jsonPostHeaders(), body: "{}" })
		.then(function (p_response) {
			return p_response.json();
		})
		.then(function (p_result) {
			if (p_result.cancelled) return;
			if (p_result.error) {
				showAlert(p_result.error);
				return;
			}
			v_aws_config_status = { needed: false, granted: true, path: p_result.path };
			updateAWSIAMFields();
		})
		.catch(function (p_err) {
			showAlert(t("connections.aws_grant_unreachable", { error: p_err }));
		});
}

/**
 * ## updateModalEditConnectionFields
 * @desc Verifies a set of arrays to either disable, enable, set as required and clear fields when necessary.
 *
 * @param  {any[]} p_disable_list IDs of elements that should be disabled.
 * @param  {any[]} p_enable_list  IDs of elements that should be enabled.
 * @param  {any[]} [p_form_cases]   IDs of elements that should be required.
 */
export function updateModalEditConnectionFields(p_disable_list, p_enable_list, p_form_cases) {
	// Disabling elements.
	for (let i = 0; i < p_disable_list.length; i++) {
		var v_item = el(p_disable_list[i]);
		v_item.setAttribute("readonly", true);
		v_item.setAttribute("disabled", true);
		v_item.value = null;
	}
	// Enabling elements.
	for (let i = 0; i < p_enable_list.length; i++) {
		var v_item = el(p_enable_list[i]);
		v_item.removeAttribute("readonly");
		v_item.removeAttribute("disabled");
	}
	// Removing 'required' class from elements inside the connection detail form.
	document.querySelectorAll("#omnidb__connections__detail_form .required").forEach((v_required_el) => {
		v_required_el.classList.remove("required");
	});
	let v_has_invalid = false;
	if (p_form_cases) {
		// Adding 'required' class to required elements inside.
		for (let i = 0; i < p_form_cases.length; i++) {
			el(p_form_cases[i]).parentElement.classList.add("required");
		}
		// Validating values of required elements.
		for (let i = 0; i < p_form_cases.length; i++) {
			if (p_form_cases[i] === "conn_form_type") {
				if (el(p_form_cases[i]).value === "-1") {
					v_has_invalid = true;
					break;
				}
			} else {
				let v_value_check = el(p_form_cases[i]).value.trim();
				if (v_value_check === "" || v_value_check === null) {
					v_has_invalid = true;
					break;
				}
			}
		}
	}
	// Enabling or Disabling the test and save buttons based on valid data of required fields.
	if (v_has_invalid) {
		el("conn_form_button_test_connection").setAttribute("disabled", true);
		el("conn_form_button_save_connection").setAttribute("disabled", true);
		el("conn_form_button_connect_once").setAttribute("disabled", true);
	} else {
		el("conn_form_button_test_connection").removeAttribute("disabled");
		el("conn_form_button_save_connection").removeAttribute("disabled");
		el("conn_form_button_connect_once").removeAttribute("disabled");
	}
}

export function updateConnectionKey(e) {
	var file = e.target.files ? e.target.files[0] : false;
	var v_input = el("conn_form_ssh_key");
	if (!file) {
		v_input.value = null;
		el("conn_form_ssh_key_input_label").textContent = t("connections.click_to_select");
		updateModalEditConnectionState({ target: el("conn_form_ssh_key_input") });
		return;
	}
	var reader = new FileReader();
	reader.onload = function (e) {
		var v_contents = /** @type {FileReader} */ (e.target).result;
		v_input.value = v_contents;
		el("conn_form_ssh_key_input_label").textContent = t("connections.key_text_loaded");
		updateModalEditConnectionState({ target: el("conn_form_ssh_key_input") });
	};
	reader.readAsText(file);
}

export function updateConnectionsTitleInfo() {
	var v_public = el("conn_list_public").checked;
	var v_group_context = el("group_selector").value;
	var v_connection_owner = false;
	var v_managing_group = v_group_context && el("group_selector").getAttribute("disabled");

	for (var i = 0; i < v_connections_data.list_items.length; i++) {
		var v_conn_obj = v_connections_data.list_items[i].data;

		if (v_conn_obj.is_mine) {
			v_connection_owner = true;
		}
	}

	// Updating empty connections info status.
	var v_empty_cards = el("connections_management_empty_all");
	var v_empty_with_public = el("connections_management_empty_with_public");
	// Updating empty connections info status.
	if (v_empty_cards) {
		if (v_connections_data.list_items.length === 0) {
			v_empty_with_public.style.display = "none";
			v_empty_cards.style.display = "";
		} else if (v_group_context !== "-1") {
			v_empty_cards.style.display = "none";
			v_empty_with_public.style.display = "none";
		} else if (v_public) {
			v_empty_cards.style.display = "none";
			v_empty_with_public.style.display = "none";
		} else if (!v_connection_owner) {
			v_empty_cards.style.display = "none";
			v_empty_with_public.style.display = "";
		}

		if (!v_public && v_managing_group && !v_connection_owner) {
			v_empty_with_public.style.display = "";
		}
	}
}

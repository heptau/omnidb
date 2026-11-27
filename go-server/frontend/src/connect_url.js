// @ts-check
/**
 * Opening a database from a URL ("omnidb://connect?url=postgresql://...", a
 * bare postgresql://... URL, or the web version's "?connect=<url>" parameter).
 *
 * The server (go-server/connect_url.go) does the parsing and the matching
 * against saved connections: a saved match is simply opened, anything else
 * pre-fills the new-connection form, where it can be saved or -- always --
 * connected without saving (connections.js's connectWithoutSaving).
 */

import { execAjax } from "./ajax_control_bridge.js";
import { prefillNewConnection } from "./connections.js";
import { showAlert } from "./notification_control.js";
import { switchSection } from "./section_switcher.js";

/**
 * @param {string} p_url
 */
export function openConnectURL(p_url) {
	execAjax(
		"/resolve_connect_url/",
		JSON.stringify({ url: p_url }),
		/** @param {any} p_return */
		function (p_return) {
			var v_result = p_return.v_data;
			if (v_result.status === "found") {
				switchSection("database");
				v_connTabControl.tag.createConnTab(v_result.conn_id);
			} else {
				prefillNewConnection(v_result.form);
			}
		},
		null,
		"box",
	);
}

/**
 * Takes the ?connect= parameter (if any) off the page URL -- it can carry a
 * password, so it must not linger in the address bar or history -- and opens
 * it.
 *
 * @returns {boolean} Whether there was one.
 */
export function handleStartupConnectParam() {
	var v_url = new URL(window.location.href);
	var v_connect = v_url.searchParams.get("connect");
	if (!v_connect) return false;
	v_url.searchParams.delete("connect");
	try {
		window.history.replaceState(null, "", v_url.pathname + v_url.search + v_url.hash);
	} catch (e) {
		/* a URL we cannot rewrite is not worth failing the open for */
	}
	openConnectURL(v_connect);
	return true;
}

/**
 * Called by the desktop shell (wails-app) when OmniDB is already running and
 * is launched again with a URL.
 *
 * @param {string} p_url
 */
export function openConnectURLFromShell(p_url) {
	if (typeof p_url !== "string" || p_url === "") {
		showAlert("Invalid connection URL");
		return;
	}
	openConnectURL(p_url);
}

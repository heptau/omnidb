"use strict";
(function() {
	// \0rolldown/runtime.js
	var __defProp = Object.defineProperty;
	var __exportAll = (all, flags) => {
		let target = Object.setPrototypeOf({}, null);
		for (var name in all) __defProp(target, name, {
			get: all[name],
			enumerable: true
		});
		if (!(flags & 1)) __defProp(target, Symbol.toStringTag, { value: "Module" });
		return flags & 2 ? target : Object.preventExtensions(target);
	};
	// src/legacy-globals.js
	/**
	* Re-publishes bundled modules onto `window`.
	*
	* Before the Vite build, every one of these files was its own <script> tag,
	* so each top-level `function foo()` became `window.foo` for free. Two things
	* still rely on that:
	*
	*   1. the files that have not been migrated yet, which call across to
	*      migrated ones by bare name;
	*   2. the `onclick="..."` attributes in workspace.html, which are evaluated
	*      against the global scope no matter what.
	*
	* Inside the bundle the files share one function scope, so they can still see
	* each other directly -- it is only the outside world that loses them. This
	* puts them back.
	*
	* Every export of every migrated module is exposed, without a hand-maintained
	* allowlist: the goal at this stage is to be indistinguishable from the
	* <script> tags being replaced, and an allowlist would just be a list of
	* things to get wrong. Pruning happens at the end of the migration, when the
	* bridge is deleted outright and the remaining genuine entry points become
	* explicit event listeners.
	*
	* @param {...object} namespaces `import * as ns` module namespace objects.
	*/
	function exposeGlobals(...namespaces) {
		for (const ns of namespaces) Object.assign(window, ns);
	}
	// src/i18n.js
	/**
	* @param {string} s
	* @param {Record<string, string | number>} [vars]
	*/
	function interpolate(s, vars) {
		if (!vars) return s;
		return s.replace(/\{(\w+)\}/g, function(whole, name) {
			return Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole;
		});
	}
	/**
	* @param {string} key
	* @param {Record<string, string | number>} [vars]
	* @returns {string}
	*/
	function t(key, vars) {
		var dict = typeof v_i18n !== "undefined" ? v_i18n : null;
		var template = dict && Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : void 0;
		if (template === void 0) {
			console.warn("i18n: missing translation key \"" + key + "\"");
			template = key;
		}
		return interpolate(template, vars);
	}
	// src/ajax_control.js
	var ajax_control_exports = /* @__PURE__ */ __exportAll({
		cancelAjax: () => cancelAjax,
		csrfSafeMethod: () => csrfSafeMethod,
		endLoading: () => endLoading,
		execAjax: () => execAjax,
		getCookie: () => getCookie,
		jsonPostHeaders: () => jsonPostHeaders,
		reportOffline: () => reportOffline,
		startLoading: () => startLoading,
		v_ajax_call: () => v_ajax_call,
		v_calls_count: () => v_calls_count,
		v_cancel_button: () => v_cancel_button,
		v_is_loading: () => v_is_loading
	});
	var v_calls_count = 0;
	var v_is_loading = false;
	/**
	* Used to add a loading gif modal above page content.
	*/
	function startLoading() {
		v_calls_count++;
		if (!v_is_loading) {
			/** @type {HTMLElement} */ document.getElementById("div_loading").style.display = "block";
			v_is_loading = true;
		}
	}
	/**
	* Used to remove a loading gif modal above page content.
	*/
	function endLoading() {
		if (v_calls_count > 0) v_calls_count--;
		if (v_calls_count == 0) {
			/** @type {HTMLElement} */ document.getElementById("div_loading").style.display = "none";
			v_is_loading = false;
		}
	}
	/**
	* Headers for a raw fetch() JSON POST to this backend: the same
	* X-CSRFToken double-submit header execAjax attaches, which every
	* non-safe-method route requires (see go-server/native_session.go's
	* requireCSRF).
	* @returns {Record<string, string>}
	*/
	function jsonPostHeaders() {
		return {
			"Content-Type": "application/json",
			"X-CSRFToken": getCookie(v_csrf_cookie_name) || ""
		};
	}
	/**
	* Used to get a cookie value from document, based on cookie name.
	* @param {string} name - the name of the cookie in the document.
	* @returns {string|null} cookie value, if exists.
	*/
	function getCookie(name) {
		/** @type {string|null} */
		var cookieValue = null;
		if (document.cookie && document.cookie !== "") {
			var cookies = document.cookie.split(";");
			for (var i = 0; i < cookies.length; i++) {
				var cookie = cookies[i].trim();
				if (cookie.substring(0, name.length + 1) === name + "=") {
					cookieValue = decodeURIComponent(cookie.substring(name.length + 1));
					break;
				}
			}
		}
		return cookieValue;
	}
	/**
	* Used to get see if a http request is one of: GET, HEAD, OPTIONS, TRACE.
	* @param {string} method - the method to be checked.
	* @returns {boolean} if the http request is one of GET, HEAD, OPTIONS, TRACE or not.
	*/
	function csrfSafeMethod(method) {
		return /^(GET|HEAD|OPTIONS|TRACE)$/.test(method);
	}
	/** @type {any} */
	var v_ajax_call = null;
	var v_cancel_button = document.getElementById("bt_cancel_ajax");
	/**
	* Abort last ajax call.
	*/
	function cancelAjax() {
		if (v_ajax_call != null) v_ajax_call.abort();
	}
	/**
	* ## execAjax
	* @desc Used to execute an AJAX call.
	*
	* Everything past p_data is optional -- the body guards each one with a null
	* check -- and most call sites stop after p_notifMode. The @param types say so
	* now; they used to be unconditional, which made every short call a type error.
	*
	* @param {String} p_url - The url of the view to be executed.
	* @param {Object} p_data - A JavaScript object containing anything you want to pass as parameter to the server. Must be in JSON.stringify format.
	* @param {Function|null} [p_successFunc] - A callback to be called if AJAX call succeeds.
	* @param {Function|null} [p_errorFunc] - A callback to be called if AJAX call succeeds but returns with errors.
	* @param {String|null} [p_notifMode] - The notification mode of this call.
	* @param {Boolean|null} [p_loading] - If this AJAX call should add a loading gif or not.
	* @param {Boolean|null} [p_cancel_button] - If the cancel button must be displayed or not.
	* @param {Function|false} [p_onAjaxErrorCallBack] - A callback to be called on AJAX error. Ex: connectivity issue.
	* @return {any} Contextual callback returns based on status cases and returned data.
	*/
	function execAjax(p_url, p_data, p_successFunc, p_errorFunc, p_notifMode, p_loading, p_cancel_button, p_onAjaxErrorCallBack = false) {
		if (p_loading == null || p_loading == true) startLoading();
		if (v_cancel_button != null) {
			v_cancel_button.style.display = "none";
			if (p_cancel_button != null && p_cancel_button == true) v_cancel_button.style.display = "block";
		}
		var v_controller = new AbortController();
		var v_handle = {
			readyState: 1,
			abort: function() {
				v_handle.readyState = 0;
				v_controller.abort();
			}
		};
		v_ajax_call = v_handle;
		var v_finishLoading = function() {
			if (p_loading == null || p_loading == true) endLoading();
		};
		var v_fail = function(msg) {
			v_finishLoading();
			if (p_onAjaxErrorCallBack) p_onAjaxErrorCallBack(msg);
			else if (msg.readyState != 0) showAlert(t("errors.request_error"));
			else if (msg.statusText != "abort") reportOffline();
		};
		(async function() {
			var p_return;
			try {
				var v_response = await fetch(v_url_folder + p_url, {
					method: "POST",
					body: new URLSearchParams({
						data: typeof p_data === "string" ? p_data : JSON.stringify(p_data),
						tab_token: ""
					}),
					headers: { "X-CSRFToken": getCookie(v_csrf_cookie_name) || "" },
					signal: v_controller.signal
				});
				if (!v_response.ok) {
					v_handle.readyState = 4;
					v_fail({
						readyState: 4,
						status: v_response.status,
						statusText: v_response.statusText
					});
					return;
				}
				p_return = await v_response.json();
			} catch (e) {
				var err = e;
				if (err && err.name === "AbortError") {
					v_handle.readyState = 0;
					v_fail({
						readyState: 0,
						status: 0,
						statusText: "abort"
					});
				} else if (err instanceof SyntaxError) {
					v_handle.readyState = 4;
					v_fail({
						readyState: 4,
						status: 200,
						statusText: "parsererror"
					});
				} else {
					v_handle.readyState = 0;
					v_fail({
						readyState: 0,
						status: 0,
						statusText: "error"
					});
				}
				return;
			}
			v_handle.readyState = 4;
			v_finishLoading();
			if (p_return.v_error) {
				if (p_return.v_error_id == 1) showAlert(t("errors.not_authenticated"));
				else if (p_errorFunc) p_errorFunc(p_return);
				else showAlert(p_return.v_data);
			} else if (p_successFunc != null) p_successFunc(p_return);
		})();
		return v_ajax_call;
	}
	/**
	* Reporting that webserver is off.
	*/
	function reportOffline() {
		showAlert(t("errors.webserver_shutdown"));
		document.getElementById("ajax_status");
	}
	// src/context_menu_guard.js
	document.addEventListener("contextmenu", function(event) {
		var v_target = event.target;
		if (!(v_target instanceof Element && v_target.closest("input, textarea, [contenteditable=\"true\"], [contenteditable=\"\"]"))) event.preventDefault();
	});
	// src/early.js
	/**
	* Entry point for the early bundle.
	*
	* These files load before the inline `startLoading()` call in workspace.html
	* and before the third-party libraries, so they cannot ride along in
	* main.js -- see README.md. ajax_control.js in particular reads
	* `#bt_cancel_ajax` out of the DOM at load time, so it also depends on
	* sitting where its <script> tag sat.
	*/
	exposeGlobals(ajax_control_exports);
	if (v_cancel_button) v_cancel_button.addEventListener("click", cancelAjax);
})();

//# sourceMappingURL=omnidb.early.js.map
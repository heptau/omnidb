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
	* Client-side translation helpers, mirroring the Go i18n package
	* (go-server/i18n/i18n.go): a flat "namespace.key" catalog, "{name}"
	* placeholder interpolation, and the same small plural rule (Czech
	* one/few/other, English/Spanish one/other -- see pluralSuffix).
	*
	* window.v_language/window.v_i18n are published by bootstrap-globals.js for
	* the workspace page (see main.js's import order). login.html has no such
	* bundle -- readLoginBootstrap below fills in the same two globals from its
	* own, much smaller "#omnidb_login_i18n" JSON blob instead (see
	* renderLoginPageForRequest in native_login.go).
	*
	* Deliberately no top-level side effects in this module: it is imported for
	* t()/tn() alone from files that end up bundled more than once (e.g.
	* ajax_control.js, which early.js/login.js and the main bundle each get their
	* own separate copy of -- see early.js's comment). Running readLoginBootstrap/
	* applyStaticI18n as an import-time side effect would then fire once per
	* bundle that happens to reach this file, in whatever order Vite loads them,
	* rather than exactly once at the right point in the page's own script
	* order. initI18n() below is the one function with side effects, called
	* explicitly by main.js/login.js only.
	*/
	function readLoginBootstrap() {
		if (typeof v_i18n !== "undefined" && v_i18n) return;
		var el = document.getElementById("omnidb_login_i18n");
		if (!el || !el.textContent) return;
		var cfg = JSON.parse(el.textContent);
		window.v_language = cfg.language;
		window.v_i18n = cfg.i18n;
	}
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
	function applyStaticI18n() {
		if (typeof v_language !== "undefined" && v_language) document.documentElement.setAttribute("lang", v_language);
		document.documentElement.style.setProperty("--i18n-empty-suffix", JSON.stringify(" (" + t("login.empty_suffix") + ")"));
		document.querySelectorAll("[data-i18n]").forEach(function(el) {
			var key = el.getAttribute("data-i18n");
			if (key) el.textContent = t(key);
		});
		[
			"title",
			"placeholder",
			"aria-label",
			"alt",
			"label"
		].forEach(function(attr) {
			document.querySelectorAll("[data-i18n-" + attr + "]").forEach(function(el) {
				var key = el.getAttribute("data-i18n-" + attr);
				if (key) el.setAttribute(attr, t(key));
			});
		});
	}
	function initI18n() {
		readLoginBootstrap();
		applyStaticI18n();
	}
	// src/notification_control.js
	var notification_control_exports = /* @__PURE__ */ __exportAll({
		checkSessionMessage: () => checkSessionMessage,
		setMessageModalTitle: () => setMessageModalTitle,
		showAlert: () => showAlert$1,
		showConfirm: () => showConfirm,
		showConfirm2: () => showConfirm2,
		showConfirm3: () => showConfirm3,
		showError: () => showError,
		showMessageModal: () => showMessageModal
	});
	var v_message_modal_animating;
	var v_message_modal_queued;
	var v_message_modal_queued_function;
	var v_shown_callback;
	/** @param {string} id @returns {HTMLElement} */
	function el(id) {
		return document.getElementById(id);
	}
	function checkSessionMessage() {
		execAjax("/check_session_message/", JSON.stringify({}), function(p_return) {
			if (p_return.v_data != "") showAlert$1(p_return.v_data);
		}, null, "box");
	}
	function initMessageModal() {
		v_message_modal_animating = false;
		v_message_modal_queued = false;
		v_message_modal_queued_function = null;
		v_shown_callback = null;
		var v_modal_message = el("modal_message");
		v_modal_message.addEventListener("hide.bs.modal", function(e) {
			v_message_modal_animating = true;
		});
		v_modal_message.addEventListener("show.bs.modal", function(e) {
			v_message_modal_animating = true;
		});
		v_modal_message.addEventListener("hidden.bs.modal", function(e) {
			el("modal_message_content").innerHTML = "";
			v_message_modal_animating = false;
			if (v_message_modal_queued == true) {
				if (v_message_modal_queued_function != null) v_message_modal_queued_function();
				bootstrap.Modal.getOrCreateInstance(v_modal_message).show();
			}
			v_message_modal_queued = false;
			v_message_modal_queued_function = null;
		});
		v_modal_message.addEventListener("shown.bs.modal", function(e) {
			v_message_modal_animating = false;
			if (v_shown_callback) {
				v_shown_callback();
				v_shown_callback = null;
			}
		});
	}
	if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initMessageModal);
	else setTimeout(initMessageModal, 0);
	/**
	* @param {(() => void)|null} [p_content_function]
	* @param {boolean|"form"|null} [p_large] true = extra-large; "form" = a fixed
	* comfortable width (shrinking only when the window is narrower), instead of
	* one of Bootstrap's breakpoint-stepped sizes.
	*/
	function showMessageModal(p_content_function, p_large) {
		var v_dialog = el("modal_message_dialog");
		var v_old_title = v_dialog.querySelector(".modal-header .modal-title");
		if (v_old_title) v_old_title.remove();
		el("modal_message_content").style.whiteSpace = "pre-line";
		v_dialog.classList.toggle("modal-xl", p_large === true);
		v_dialog.classList.toggle("omnidb__modal--form", p_large === "form");
		if (!v_message_modal_animating) {
			if (p_content_function != null) p_content_function();
			bootstrap.Modal.getOrCreateInstance(el("modal_message")).show();
		} else {
			v_message_modal_queued = true;
			v_message_modal_queued_function = p_content_function;
		}
	}
	/**
	* Puts a title (optional icon + text) in the shared message modal's header.
	* Call it from a showConfirm/showAlert shown-callback; the next dialog opened
	* through showMessageModal clears it again.
	* @param {string} p_text
	* @param {string|null} [p_icon_class] e.g. "fas node-all fa-table node-table"
	*/
	function setMessageModalTitle(p_text, p_icon_class = null) {
		var v_header = el("modal_message_dialog").querySelector(".modal-header");
		if (!v_header) return;
		var v_title = document.createElement("h5");
		v_title.className = "modal-title";
		if (p_icon_class) {
			var v_icon = document.createElement("i");
			v_icon.className = p_icon_class;
			v_title.style.gap = "6px";
			v_title.appendChild(v_icon);
		}
		v_title.appendChild(document.createTextNode(p_text));
		v_header.insertBefore(v_title, v_header.firstChild);
	}
	/**
	* Goes through showAlert, which resets the shared OK button's handler: a
	* handler left by an earlier confirmation would run that action once more.
	* @param {string} p_message
	*/
	function showError(p_message) {
		showAlert$1(p_message);
	}
	/**
	* @param {string} p_info
	* @param {(() => void)|null} [p_funcYes]
	* @param {boolean|null} [p_large]
	* @param {boolean} [p_is_html]
	*/
	function showAlert$1(p_info, p_funcYes = null, p_large = null, p_is_html = false) {
		var v_create_content_function = function() {
			var v_content_div = el("modal_message_content");
			var v_button_yes = el("modal_message_yes");
			var v_button_ok = el("modal_message_ok");
			var v_button_no = el("modal_message_no");
			var v_button_cancel = el("modal_message_cancel");
			if (p_is_html) v_content_div.innerHTML = p_info;
			else v_content_div.textContent = p_info;
			v_button_ok.textContent = t("common.ok");
			v_button_ok.onclick = function() {
				if (p_funcYes != null) p_funcYes();
			};
			v_button_yes.style.display = "none";
			v_button_ok.style.display = "";
			v_button_no.style.display = "none";
			v_button_cancel.style.display = "none";
		};
		showMessageModal(v_create_content_function, p_large);
	}
	/**
	* @param {string} p_info
	* @param {(() => void)|null} [p_funcYes]
	* @param {(() => void)|null} [p_funcNo]
	* @param {(() => void)|null} [p_shownCallback]
	* @param {boolean|"form"|null} [p_large] see showMessageModal
	* @param {string|null} [p_yes_label] Overrides the affirmative button's label
	* (default "OK") -- e.g. "Delete", so a destructive confirmation names the
	* actual action instead of a generic acknowledgement.
	*/
	function showConfirm(p_info, p_funcYes = null, p_funcNo = null, p_shownCallback = null, p_large = null, p_yes_label = null) {
		var v_create_content_function = function() {
			if (p_shownCallback != null) v_shown_callback = p_shownCallback;
			var v_content_div = el("modal_message_content");
			var v_button_yes = el("modal_message_yes");
			var v_button_ok = el("modal_message_ok");
			var v_button_no = el("modal_message_no");
			var v_button_cancel = el("modal_message_cancel");
			v_content_div.textContent = p_info;
			v_button_ok.textContent = p_yes_label || t("common.ok");
			v_button_ok.onclick = function() {
				if (p_funcYes != null) p_funcYes();
			};
			v_button_cancel.onclick = function() {
				if (p_funcNo) p_funcNo();
			};
			v_button_yes.style.display = "none";
			v_button_no.style.display = "none";
			v_button_ok.style.display = "";
			v_button_cancel.style.display = "";
		};
		showMessageModal(v_create_content_function, p_large);
	}
	/**
	* @param {string} p_info
	* @param {() => void} p_funcYes
	* @param {(() => void)|null} [p_funcNo]
	*/
	function showConfirm2(p_info, p_funcYes, p_funcNo) {
		showMessageModal(function() {
			var v_content_div = el("modal_message_content");
			var v_button_yes = el("modal_message_yes");
			var v_button_ok = el("modal_message_ok");
			var v_button_no = el("modal_message_no");
			var v_button_cancel = el("modal_message_cancel");
			v_content_div.textContent = p_info;
			v_button_yes.onclick = function() {
				p_funcYes();
			};
			v_button_no.onclick = function() {
				if (p_funcNo != null) p_funcNo();
			};
			v_button_cancel.onclick = function() {};
			v_button_yes.style.display = "";
			v_button_no.style.display = "";
			v_button_ok.style.display = "none";
			v_button_cancel.style.display = "";
		});
	}
	/**
	* @param {string} p_info
	* @param {() => void} p_funcYes
	* @param {(() => void)|null} [p_funcNo]
	*/
	function showConfirm3(p_info, p_funcYes, p_funcNo) {
		showMessageModal(function() {
			var v_content_div = el("modal_message_content");
			var v_button_yes = el("modal_message_yes");
			var v_button_ok = el("modal_message_ok");
			var v_button_no = el("modal_message_no");
			var v_button_cancel = el("modal_message_cancel");
			v_content_div.textContent = p_info;
			v_button_yes.onclick = function() {
				p_funcYes();
			};
			v_button_no.onclick = function() {
				if (p_funcNo != null) p_funcNo();
			};
			v_button_yes.style.display = "";
			v_button_no.style.display = "";
			v_button_ok.style.display = "none";
			v_button_cancel.style.display = "none";
		});
	}
	// src/ajax_control.js
	var ajax_control_exports = /* @__PURE__ */ __exportAll({
		cancelAjax: () => cancelAjax,
		csrfSafeMethod: () => csrfSafeMethod,
		endLoading: () => endLoading,
		execAjax: () => execAjax$1,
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
	function execAjax$1(p_url, p_data, p_successFunc, p_errorFunc, p_notifMode, p_loading, p_cancel_button, p_onAjaxErrorCallBack = false) {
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
	// src/passkeys.js
	/**
	* Pure WebAuthn helpers shared by the login page (login_page.js) and the
	* workspace's Settings > Passkeys pane (passkeys_settings.js). No requests and
	* no imports on purpose: the workspace must reach execAjax through
	* ajax_control_bridge.js and the login page through ajax_control.js, so each
	* caller does its own requests. The server side is go-server/passkeys.go; its
	* begin/finish endpoints speak WebAuthn's JSON shape with base64url fields,
	* converted here to and from the ArrayBuffers the browser API wants (the
	* browser's own parse*FromJSON/toJSON helpers are not in every webview yet).
	*
	* No top-level side effects: this file is bundled into both entry points.
	*/
	/** @param {string} s */
	function b64urlToBuffer(s) {
		const pad = "=".repeat((4 - s.length % 4) % 4);
		const bin = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
		const out = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
		return out.buffer;
	}
	/** @param {ArrayBuffer | null | undefined} buf */
	function bufferToB64url(buf) {
		if (!buf) return "";
		let bin = "";
		for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
		return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
	}
	/** True when this browser can do passkeys at all (it also needs HTTPS or localhost). */
	function passkeysSupported() {
		return typeof window.PublicKeyCredential !== "undefined" && !!navigator.credentials;
	}
	/** WebAuthn is only exposed on HTTPS and localhost. */
	function passkeysUsable() {
		return passkeysSupported() && window.isSecureContext;
	}
	/**
	* @param {any} descriptors
	* @returns {PublicKeyCredentialDescriptor[]}
	*/
	function decodeDescriptors(descriptors) {
		return (descriptors || []).map((d) => ({
			...d,
			id: b64urlToBuffer(d.id)
		}));
	}
	/**
	* Asks the authenticator to create a passkey.
	* @param {any} options the server's `options` ({publicKey: ...})
	*/
	async function createCredential(options) {
		const pk = options.publicKey;
		const cred = await navigator.credentials.create({ publicKey: {
			...pk,
			challenge: b64urlToBuffer(pk.challenge),
			user: {
				...pk.user,
				id: b64urlToBuffer(pk.user.id)
			},
			excludeCredentials: decodeDescriptors(pk.excludeCredentials)
		} });
		if (!cred) throw new Error("no credential");
		const resp = cred.response;
		return {
			id: cred.id,
			rawId: bufferToB64url(cred.rawId),
			type: cred.type,
			authenticatorAttachment: cred.authenticatorAttachment || void 0,
			clientExtensionResults: cred.getClientExtensionResults(),
			response: {
				clientDataJSON: bufferToB64url(resp.clientDataJSON),
				attestationObject: bufferToB64url(resp.attestationObject),
				transports: resp.getTransports ? resp.getTransports() : []
			}
		};
	}
	/**
	* Asks the authenticator for an assertion (sign-in).
	* @param {any} options the server's `options` ({publicKey: ...})
	* @param {{ conditional?: boolean, signal?: AbortSignal }} [opts]
	*/
	async function getAssertion(options, opts = {}) {
		const pk = options.publicKey;
		/** @type {any} */
		const request = {
			publicKey: {
				...pk,
				challenge: b64urlToBuffer(pk.challenge),
				allowCredentials: decodeDescriptors(pk.allowCredentials)
			},
			signal: opts.signal
		};
		if (opts.conditional) request.mediation = "conditional";
		const cred = await navigator.credentials.get(request);
		if (!cred) throw new Error("no credential");
		const resp = cred.response;
		return {
			id: cred.id,
			rawId: bufferToB64url(cred.rawId),
			type: cred.type,
			authenticatorAttachment: cred.authenticatorAttachment || void 0,
			clientExtensionResults: cred.getClientExtensionResults(),
			response: {
				clientDataJSON: bufferToB64url(resp.clientDataJSON),
				authenticatorData: bufferToB64url(resp.authenticatorData),
				signature: bufferToB64url(resp.signature),
				userHandle: bufferToB64url(resp.userHandle)
			}
		};
	}
	// src/login_page.js
	/**
	* The login page's own behaviour: field validation, sign-in, and the bindings
	* for the three controls on the form.
	*
	* This used to be an inline `<script>` at the bottom of static/login.html, with
	* `onchange=`/`onkeydown=`/`onclick=` attributes pointing at it. It is here so
	* the page carries no executable markup -- the same reason the workspace's
	* handlers moved into dom_event_bindings.js. See README.md.
	*
	* v_url_folder and v_csrf_cookie_name stay in the page: they are server-rendered
	* values, and ajax_control.js reads them off `window`.
	*/
	/**
	* Marks the field's wrapper empty or not, which is what the label animation and
	* the red outline are driven from.
	*
	* @param {HTMLInputElement | null} field
	*/
	function validateField(field) {
		if (!field) return;
		const parent = field.parentElement;
		if (!parent) return;
		if (field.value !== null && field.value !== "") parent.classList.remove("isEmpty");
		else parent.classList.add("isEmpty");
	}
	/** @returns {HTMLInputElement} */
	var userField = () => document.getElementById("txt_user");
	/** @returns {HTMLInputElement} */
	var pwdField = () => document.getElementById("txt_pwd");
	/**
	* Marks every empty field and reports whether any was.
	*
	* The original wrote `{el: field, val: field.value}` objects and then tested the
	* *object* against null and '', which is never true -- so it marked nothing and
	* always reported no errors, and sign-in went ahead with empty fields for the
	* server to reject. The fields themselves are tested now.
	*/
	function markEmptyFields() {
		let anyEmpty = false;
		for (const field of [userField(), pwdField()]) {
			if (!field || field.value === "") anyEmpty = true;
			validateField(field);
		}
		return anyEmpty;
	}
	/**
	* The ?connect= database URL the login page was opened with. It is taken out
	* of the address bar at startup (it may carry a password, which must not
	* linger in the browser history) and kept here until sign-in succeeds.
	* @type {string | null}
	*/
	var pendingConnectURL = null;
	/**
	* Goes to the workspace after a successful sign-in. A database URL the login
	* page was opened with (?connect=) rides along, and the workspace then opens it.
	*/
	function openWorkspace() {
		const connect = pendingConnectURL;
		const query = connect ? "?connect=" + encodeURIComponent(connect) : "";
		window.open(v_url_folder + "/workspace/" + query, "_self");
	}
	/** @type {AbortController | null} */
	var conditionalAbort = null;
	/**
	* Passkey sign-in. With `conditional` it runs in the background and the browser
	* offers the passkey in the username field's autofill list; otherwise it opens
	* the browser's passkey dialog straight away (the "Sign in with a passkey"
	* button). Cancelling the browser's dialog is silent.
	*
	* @param {boolean} conditional
	*/
	function passkeySignIn(conditional) {
		if (conditionalAbort) {
			conditionalAbort.abort();
			conditionalAbort = null;
		}
		const quiet = () => {};
		execAjax$1("/passkey/login/begin", "{}", async (begin) => {
			const abort = new AbortController();
			if (conditional) conditionalAbort = abort;
			let credential;
			try {
				credential = await getAssertion(begin.v_data.options, {
					conditional,
					signal: abort.signal
				});
			} catch (_) {
				return;
			}
			if (conditional) conditionalAbort = null;
			execAjax$1("/passkey/login/finish", JSON.stringify({
				session_id: begin.v_data.session_id,
				credential
			}), (ret) => {
				if (ret.v_data === 0) openWorkspace();
				else showAlert$1(t("passkey.error.failed"));
			}, (ret) => {
				showAlert$1(ret.v_data);
				startConditionalPasskeySignIn();
			}, "box");
		}, conditional ? quiet : null, "box", false, null, conditional ? quiet : false);
	}
	/**
	* Invitation mode: the page was opened from an invitation link
	* (/omnidb_login/#invite=TOKEN). The fragment is taken out of the address bar
	* at once; the sign-in form gives way to "create your passkey".
	* @param {string} token
	*/
	function startInvite(token) {
		execAjax$1("/invite/info", JSON.stringify({ token }), (info) => {
			for (const el of document.querySelectorAll(".omnidb__login__input-wrapper, #bt_sign_in, #bt_passkey_sign_in"))
 /** @type {HTMLElement} */ el.style.display = "none";
			const block = document.getElementById("invite_block");
			block.style.display = "";
			const text = document.getElementById("invite_text");
			text.textContent = t("login.invite_welcome", { name: info.v_data.username });
			const button = document.getElementById("bt_invite_register");
			if (!passkeysUsable()) {
				const hint = document.getElementById("invite_hint");
				hint.textContent = passkeysSupported() ? t("login.invite_https") : t("settings.passkeys.unsupported");
				hint.style.display = "";
				button.disabled = true;
				return;
			}
			button.addEventListener("click", () => acceptInvite(token));
		}, (err) => showAlert$1(err.v_data));
	}
	/** @param {string} token */
	function acceptInvite(token) {
		execAjax$1("/invite/register/begin", JSON.stringify({ token }), async (begin) => {
			let credential;
			try {
				credential = await createCredential(begin.v_data.options);
			} catch (e) {
				if (!(e instanceof DOMException) || e.name !== "NotAllowedError" && e.name !== "AbortError") showAlert$1(t("passkey.error.failed"));
				return;
			}
			execAjax$1("/invite/register/finish", JSON.stringify({
				token,
				session_id: begin.v_data.session_id,
				name: t("settings.passkeys.default_name"),
				credential
			}), (ret) => {
				if (ret.v_data === 0) openWorkspace();
				else showAlert$1(t("passkey.error.failed"));
			}, null, "box");
		}, null, "box", false);
	}
	/** Background "passkeys in the username autofill" sign-in, where supported. */
	async function startConditionalPasskeySignIn() {
		try {
			if (!await PublicKeyCredential.isConditionalMediationAvailable?.()) return;
		} catch (_) {
			return;
		}
		passkeySignIn(true);
	}
	function signIn() {
		const user = userField();
		const pwd = pwdField();
		user.blur();
		pwd.blur();
		if (markEmptyFields()) return;
		execAjax$1("/sign_in/", JSON.stringify({
			p_username: user.value,
			p_pwd: pwd.value
		}), function(p_return) {
			if (p_return.v_data >= 0) openWorkspace();
			else if (p_return.v_data == -2) showAlert$1(t("login.invalid_token"));
			else if (p_return.v_data == -3) showAlert$1(t("login.passkey_required") + (window.isSecureContext ? "" : " " + t("login.passkey_required_https")));
			else showAlert$1(t("login.invalid_credentials"));
		}, null, "box");
	}
	/**
	* Wires the form and does the page's startup work.
	*
	* Called from login.js *after* exposeGlobals, not at module evaluation, and that
	* ordering is load-bearing: notification_control.js's checkSessionMessage calls
	* execAjax as a bare global (it is one of the three files that appear in more
	* than one bundle and so cannot import from each other -- see README.md), so it
	* throws ReferenceError until exposeGlobals has published it. The inline script
	* this replaces got the same ordering for free by sitting in $(document).ready.
	*
	* The bundle's <script> tag is at the bottom of the page, below the form, so
	* every element already exists by the time this runs.
	*/
	function initLoginPage() {
		const startURL = new URL(window.location.href);
		pendingConnectURL = startURL.searchParams.get("connect");
		if (pendingConnectURL !== null) {
			startURL.searchParams.delete("connect");
			window.history.replaceState(null, "", startURL.pathname + startURL.search + startURL.hash);
		}
		checkSessionMessage();
		markEmptyFields();
		for (const field of [userField(), pwdField()]) {
			if (!field) continue;
			field.addEventListener("change", () => validateField(field));
			field.addEventListener("keydown", (event) => {
				if (event.key === "Enter") signIn();
			});
		}
		const signInButton = document.getElementById("bt_sign_in");
		if (signInButton) signInButton.addEventListener("click", () => signIn());
		const inviteToken = new URLSearchParams(window.location.hash.slice(1)).get("invite");
		if (inviteToken) {
			window.history.replaceState(null, "", startURL.pathname + startURL.search);
			startInvite(inviteToken);
		}
		const passkeyButton = document.getElementById("bt_passkey_sign_in");
		if (passkeyButton && passkeysSupported()) {
			passkeyButton.style.display = "";
			passkeyButton.addEventListener("click", () => passkeySignIn(false));
			if (!inviteToken) startConditionalPasskeySignIn();
		}
		if (v_cancel_button) v_cancel_button.addEventListener("click", cancelAjax);
	}
	// src/modal_drag.js
	/**
	* Makes every Bootstrap modal draggable by its title bar.
	*
	* One delegated listener on `document` covers all modals (static and
	* dynamically created ones alike). The offset is applied through the CSS
	* `translate` property, which composes with Bootstrap's own `transform`-based
	* fade-in animation instead of fighting it, and is reset whenever the modal
	* is hidden so the next opening starts centered again.
	*/
	/** @type {{dialog: HTMLElement, startX: number, startY: number, baseX: number, baseY: number} | null} */
	var drag = null;
	/** @param {HTMLElement} dialog */
	function currentOffset(dialog) {
		return {
			x: parseFloat(dialog.dataset.dragX || "0"),
			y: parseFloat(dialog.dataset.dragY || "0")
		};
	}
	/** @param {PointerEvent} e */
	function onPointerDown(e) {
		if (e.button !== 0 || !(e.target instanceof Element)) return;
		const header = e.target.closest(".modal-header");
		if (!header) return;
		if (e.target.closest("button, a, input, select, textarea, .close, .btn-close")) return;
		const dialog = header.closest(".modal-dialog");
		if (!dialog) return;
		const { x, y } = currentOffset(dialog);
		drag = {
			dialog,
			startX: e.clientX,
			startY: e.clientY,
			baseX: x,
			baseY: y
		};
		document.body.style.userSelect = "none";
		e.preventDefault();
	}
	/** @param {PointerEvent} e */
	function onPointerMove(e) {
		if (!drag) return;
		if ((e.buttons & 1) === 0) {
			endDrag();
			return;
		}
		const { dialog } = drag;
		let x = drag.baseX + e.clientX - drag.startX;
		let y = drag.baseY + e.clientY - drag.startY;
		const rect = dialog.getBoundingClientRect();
		const cur = currentOffset(dialog);
		const naturalLeft = rect.left - cur.x;
		const naturalTop = rect.top - cur.y;
		const margin = 40;
		x = Math.min(Math.max(x, margin - rect.width - naturalLeft), window.innerWidth - margin - naturalLeft);
		y = Math.min(Math.max(y, -naturalTop), window.innerHeight - 28 - naturalTop);
		dialog.dataset.dragX = String(x);
		dialog.dataset.dragY = String(y);
		dialog.style.translate = `${x}px ${y}px`;
	}
	function endDrag() {
		if (!drag) return;
		drag = null;
		document.body.style.userSelect = "";
	}
	/** @param {Event} e */
	function resetPosition(e) {
		const modal = e.target;
		if (!(modal instanceof Element)) return;
		const dialog = modal.querySelector(".modal-dialog");
		if (!dialog) return;
		dialog.style.translate = "";
		delete dialog.dataset.dragX;
		delete dialog.dataset.dragY;
	}
	function initModalDrag() {
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("pointermove", onPointerMove);
		document.addEventListener("pointerup", endDrag);
		document.addEventListener("pointercancel", endDrag);
		document.addEventListener("hidden.bs.modal", resetPosition);
	}
	// src/login.js
	/**
	* Entry point for the login page's bundle.
	*
	* static/login.html is a separate page from the workspace and only ever loaded
	* three of these files. It gets its own bundle rather than the workspace's
	* 1.2 MB one, which it has no use for.
	*
	* login_page.js holds what used to be the page's own inline <script>. Its
	* startup runs *after* exposeGlobals -- see the comment on initLoginPage for why
	* that order matters. The page carries no executable markup now.
	*/
	initI18n();
	initModalDrag();
	exposeGlobals(notification_control_exports, ajax_control_exports);
	initLoginPage();
})();

//# sourceMappingURL=omnidb.login.js.map
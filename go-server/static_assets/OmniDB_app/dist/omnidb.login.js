(function() {
  "use strict";
  function exposeGlobals(...namespaces) {
    for (const ns of namespaces) {
      Object.assign(window, ns);
    }
  }
  function readLoginBootstrap() {
    if (typeof v_i18n !== "undefined" && v_i18n) return;
    var el2 = document.getElementById("omnidb_login_i18n");
    if (!el2 || !el2.textContent) return;
    var cfg = JSON.parse(el2.textContent);
    window.v_language = cfg.language;
    window.v_i18n = cfg.i18n;
  }
  function interpolate(s, vars) {
    if (!vars) return s;
    return s.replace(/\{(\w+)\}/g, function(whole, name) {
      return Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole;
    });
  }
  function t(key, vars) {
    var dict = typeof v_i18n !== "undefined" ? v_i18n : null;
    var template = dict && Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : void 0;
    if (template === void 0) {
      console.warn('i18n: missing translation key "' + key + '"');
      template = key;
    }
    return interpolate(template, vars);
  }
  function applyStaticI18n() {
    if (typeof v_language !== "undefined" && v_language) {
      document.documentElement.setAttribute("lang", v_language);
    }
    document.documentElement.style.setProperty("--i18n-empty-suffix", JSON.stringify(" (" + t("login.empty_suffix") + ")"));
    document.querySelectorAll("[data-i18n]").forEach(function(el2) {
      var key = el2.getAttribute("data-i18n");
      if (key) el2.textContent = t(key);
    });
    ["title", "placeholder", "aria-label", "alt", "label"].forEach(function(attr) {
      document.querySelectorAll("[data-i18n-" + attr + "]").forEach(function(el2) {
        var key = el2.getAttribute("data-i18n-" + attr);
        if (key) el2.setAttribute(attr, t(key));
      });
    });
  }
  function initI18n() {
    readLoginBootstrap();
    applyStaticI18n();
  }
  var v_message_modal_animating, v_message_modal_queued, v_message_modal_queued_function, v_shown_callback;
  function el(id) {
    return (
      /** @type {HTMLElement} */
      document.getElementById(id)
    );
  }
  function checkSessionMessage() {
    execAjax(
      "/check_session_message/",
      JSON.stringify({}),
      function(p_return) {
        if (p_return.v_data != "") showAlert$1(p_return.v_data);
      },
      null,
      "box"
    );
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
  function showError(p_message) {
    var v_content_div = el("modal_message_content");
    var v_button_yes = el("modal_message_yes");
    var v_button_ok = el("modal_message_ok");
    var v_button_no = el("modal_message_no");
    var v_button_cancel = el("modal_message_cancel");
    v_content_div.textContent = p_message;
    v_button_ok.textContent = t("common.ok");
    v_button_yes.style.display = "none";
    v_button_ok.style.display = "";
    v_button_no.style.display = "none";
    v_button_cancel.style.display = "none";
    showMessageModal();
    setTimeout(function() {
      v_button_yes.focus();
    }, 500);
  }
  function showAlert$1(p_info, p_funcYes = null, p_large = null, p_is_html = false) {
    var v_create_content_function = function() {
      var v_content_div = el("modal_message_content");
      var v_button_yes = el("modal_message_yes");
      var v_button_ok = el("modal_message_ok");
      var v_button_no = el("modal_message_no");
      var v_button_cancel = el("modal_message_cancel");
      if (p_is_html) {
        v_content_div.innerHTML = p_info;
      } else {
        v_content_div.textContent = p_info;
      }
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
  function showConfirm2(p_info, p_funcYes, p_funcNo) {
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
      if (p_funcNo != null) {
        p_funcNo();
      }
    };
    v_button_cancel.onclick = function() {
    };
    v_button_yes.style.display = "";
    v_button_no.style.display = "";
    v_button_ok.style.display = "none";
    v_button_cancel.style.display = "";
    showMessageModal();
  }
  function showConfirm3(p_info, p_funcYes, p_funcNo) {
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
      if (p_funcNo != null) {
        p_funcNo();
      }
    };
    v_button_yes.style.display = "";
    v_button_no.style.display = "";
    v_button_ok.style.display = "none";
    v_button_cancel.style.display = "none";
    showMessageModal();
  }
  const notificationControl = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.defineProperty({
    __proto__: null,
    checkSessionMessage,
    setMessageModalTitle,
    showAlert: showAlert$1,
    showConfirm,
    showConfirm2,
    showConfirm3,
    showError,
    showMessageModal
  }, Symbol.toStringTag, { value: "Module" }));
  var v_calls_count = 0;
  var v_is_loading = false;
  function startLoading() {
    v_calls_count++;
    if (!v_is_loading) {
      document.getElementById("div_loading").style.display = "block";
      v_is_loading = true;
    }
  }
  function endLoading() {
    if (v_calls_count > 0) {
      v_calls_count--;
    }
    if (v_calls_count == 0) {
      document.getElementById("div_loading").style.display = "none";
      v_is_loading = false;
    }
  }
  function jsonPostHeaders() {
    return {
      "Content-Type": "application/json",
      "X-CSRFToken": getCookie(v_csrf_cookie_name) || ""
    };
  }
  function getCookie(name) {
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
  function csrfSafeMethod(method) {
    return /^(GET|HEAD|OPTIONS|TRACE)$/.test(method);
  }
  var v_ajax_call = null;
  var v_cancel_button = document.getElementById("bt_cancel_ajax");
  function cancelAjax() {
    if (v_ajax_call != null) {
      v_ajax_call.abort();
    }
  }
  function execAjax$1(p_url, p_data, p_successFunc, p_errorFunc, p_notifMode, p_loading, p_cancel_button, p_onAjaxErrorCallBack = false) {
    if (p_loading == null || p_loading == true) {
      startLoading();
    }
    if (v_cancel_button != null) {
      v_cancel_button.style.display = "none";
      if (p_cancel_button != null && p_cancel_button == true) {
        v_cancel_button.style.display = "block";
      }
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
      if (p_loading == null || p_loading == true) {
        endLoading();
      }
    };
    var v_fail = function(msg) {
      v_finishLoading();
      if (p_onAjaxErrorCallBack) {
        p_onAjaxErrorCallBack(msg);
      } else {
        if (msg.readyState != 0) {
          showAlert(t("errors.request_error"));
        } else {
          if (msg.statusText != "abort") {
            reportOffline();
          }
        }
      }
    };
    (async function() {
      var p_return;
      try {
        var v_response = await fetch(v_url_folder + p_url, {
          method: "POST",
          // URLSearchParams sets the form-urlencoded Content-Type itself.
          body: new URLSearchParams({
            data: typeof p_data === "string" ? p_data : JSON.stringify(p_data),
            tab_token: ""
          }),
          headers: { "X-CSRFToken": getCookie(v_csrf_cookie_name) || "" },
          signal: v_controller.signal
        });
        if (!v_response.ok) {
          v_handle.readyState = 4;
          v_fail({ readyState: 4, status: v_response.status, statusText: v_response.statusText });
          return;
        }
        p_return = await v_response.json();
      } catch (e) {
        var err = (
          /** @type {any} */
          e
        );
        if (err && err.name === "AbortError") {
          v_handle.readyState = 0;
          v_fail({ readyState: 0, status: 0, statusText: "abort" });
        } else if (err instanceof SyntaxError) {
          v_handle.readyState = 4;
          v_fail({ readyState: 4, status: 200, statusText: "parsererror" });
        } else {
          v_handle.readyState = 0;
          v_fail({ readyState: 0, status: 0, statusText: "error" });
        }
        return;
      }
      v_handle.readyState = 4;
      v_finishLoading();
      if (p_return.v_error) {
        if (p_return.v_error_id == 1) {
          showAlert(t("errors.not_authenticated"));
        } else if (p_errorFunc) {
          p_errorFunc(p_return);
        } else {
          showAlert(p_return.v_data);
        }
      } else {
        if (p_successFunc != null) {
          p_successFunc(p_return);
        }
      }
    })();
    return v_ajax_call;
  }
  function reportOffline() {
    showAlert(t("errors.webserver_shutdown"));
    document.getElementById("ajax_status");
  }
  const ajaxControl = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Object.defineProperty({
    __proto__: null,
    cancelAjax,
    csrfSafeMethod,
    endLoading,
    execAjax: execAjax$1,
    getCookie,
    jsonPostHeaders,
    reportOffline,
    startLoading,
    get v_ajax_call() {
      return v_ajax_call;
    },
    get v_calls_count() {
      return v_calls_count;
    },
    v_cancel_button,
    get v_is_loading() {
      return v_is_loading;
    }
  }, Symbol.toStringTag, { value: "Module" }));
  document.addEventListener("contextmenu", function(event) {
    var v_target = event.target;
    var v_editable = v_target instanceof Element && v_target.closest('input, textarea, [contenteditable="true"], [contenteditable=""]');
    if (!v_editable) {
      event.preventDefault();
    }
  });
  function b64urlToBuffer(s) {
    const pad = "=".repeat((4 - s.length % 4) % 4);
    const bin = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  }
  function bufferToB64url(buf) {
    if (!buf) return "";
    let bin = "";
    for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function passkeysSupported() {
    return typeof window.PublicKeyCredential !== "undefined" && !!navigator.credentials;
  }
  function passkeysUsable() {
    return passkeysSupported() && window.isSecureContext;
  }
  function decodeDescriptors(descriptors) {
    return (descriptors || []).map((d) => ({ ...d, id: b64urlToBuffer(d.id) }));
  }
  async function createCredential(options) {
    const pk = options.publicKey;
    const cred = (
      /** @type {PublicKeyCredential | null} */
      await navigator.credentials.create({
        publicKey: {
          ...pk,
          challenge: b64urlToBuffer(pk.challenge),
          user: { ...pk.user, id: b64urlToBuffer(pk.user.id) },
          excludeCredentials: decodeDescriptors(pk.excludeCredentials)
        }
      })
    );
    if (!cred) throw new Error("no credential");
    const resp = (
      /** @type {AuthenticatorAttestationResponse} */
      cred.response
    );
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
  async function getAssertion(options, opts = {}) {
    const pk = options.publicKey;
    const request = {
      publicKey: {
        ...pk,
        challenge: b64urlToBuffer(pk.challenge),
        allowCredentials: decodeDescriptors(pk.allowCredentials)
      },
      signal: opts.signal
    };
    if (opts.conditional) request.mediation = "conditional";
    const cred = (
      /** @type {PublicKeyCredential | null} */
      await navigator.credentials.get(request)
    );
    if (!cred) throw new Error("no credential");
    const resp = (
      /** @type {AuthenticatorAssertionResponse} */
      cred.response
    );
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
  function validateField(field) {
    if (!field) return;
    const parent = field.parentElement;
    if (!parent) return;
    if (field.value !== null && field.value !== "") {
      parent.classList.remove("isEmpty");
    } else {
      parent.classList.add("isEmpty");
    }
  }
  const userField = () => (
    /** @type {HTMLInputElement} */
    document.getElementById("txt_user")
  );
  const pwdField = () => (
    /** @type {HTMLInputElement} */
    document.getElementById("txt_pwd")
  );
  function markEmptyFields() {
    let anyEmpty = false;
    for (const field of [userField(), pwdField()]) {
      if (!field || field.value === "") anyEmpty = true;
      validateField(field);
    }
    return anyEmpty;
  }
  let pendingConnectURL = null;
  function openWorkspace() {
    const connect = pendingConnectURL;
    const query = connect ? "?connect=" + encodeURIComponent(connect) : "";
    window.open(v_url_folder + "/workspace/" + query, "_self");
  }
  let conditionalAbort = null;
  function passkeySignIn(conditional) {
    if (conditionalAbort) {
      conditionalAbort.abort();
      conditionalAbort = null;
    }
    const quiet = () => {
    };
    execAjax$1(
      "/passkey/login/begin",
      "{}",
      async (begin) => {
        const abort = new AbortController();
        if (conditional) conditionalAbort = abort;
        let credential;
        try {
          credential = await getAssertion(begin.v_data.options, { conditional, signal: abort.signal });
        } catch (_) {
          return;
        }
        if (conditional) conditionalAbort = null;
        execAjax$1(
          "/passkey/login/finish",
          JSON.stringify({ session_id: begin.v_data.session_id, credential }),
          (ret) => {
            if (ret.v_data === 0) openWorkspace();
            else showAlert$1(t("passkey.error.failed"));
          },
          (ret) => {
            showAlert$1(ret.v_data);
            startConditionalPasskeySignIn();
          },
          "box"
        );
      },
      conditional ? quiet : null,
      "box",
      false,
      null,
      conditional ? quiet : false
    );
  }
  function startInvite(token) {
    execAjax$1(
      "/invite/info",
      JSON.stringify({ token }),
      (info) => {
        for (const el2 of document.querySelectorAll(".omnidb__login__input-wrapper, #bt_sign_in, #bt_passkey_sign_in")) {
          el2.style.display = "none";
        }
        const block = (
          /** @type {HTMLElement} */
          document.getElementById("invite_block")
        );
        block.style.display = "";
        const text = (
          /** @type {HTMLElement} */
          document.getElementById("invite_text")
        );
        text.textContent = t("login.invite_welcome", { name: info.v_data.username });
        const button = (
          /** @type {HTMLButtonElement} */
          document.getElementById("bt_invite_register")
        );
        if (!passkeysUsable()) {
          const hint = (
            /** @type {HTMLElement} */
            document.getElementById("invite_hint")
          );
          hint.textContent = passkeysSupported() ? t("login.invite_https") : t("settings.passkeys.unsupported");
          hint.style.display = "";
          button.disabled = true;
          return;
        }
        button.addEventListener("click", () => acceptInvite(token));
      },
      (err) => showAlert$1(err.v_data)
    );
  }
  function acceptInvite(token) {
    execAjax$1(
      "/invite/register/begin",
      JSON.stringify({ token }),
      async (begin) => {
        let credential;
        try {
          credential = await createCredential(begin.v_data.options);
        } catch (e) {
          if (!(e instanceof DOMException) || e.name !== "NotAllowedError" && e.name !== "AbortError") {
            showAlert$1(t("passkey.error.failed"));
          }
          return;
        }
        execAjax$1(
          "/invite/register/finish",
          JSON.stringify({
            token,
            session_id: begin.v_data.session_id,
            name: t("settings.passkeys.default_name"),
            credential
          }),
          (ret) => {
            if (ret.v_data === 0) openWorkspace();
            else showAlert$1(t("passkey.error.failed"));
          },
          null,
          "box"
        );
      },
      null,
      "box",
      false
    );
  }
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
    execAjax$1(
      "/sign_in/",
      JSON.stringify({ p_username: user.value, p_pwd: pwd.value }),
      function(p_return) {
        if (p_return.v_data >= 0) {
          openWorkspace();
        } else if (p_return.v_data == -2) {
          showAlert$1(t("login.invalid_token"));
        } else if (p_return.v_data == -3) {
          showAlert$1(
            t("login.passkey_required") + (window.isSecureContext ? "" : " " + t("login.passkey_required_https"))
          );
        } else {
          showAlert$1(t("login.invalid_credentials"));
        }
      },
      null
    );
  }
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
    if (v_cancel_button) {
      v_cancel_button.addEventListener("click", cancelAjax);
    }
  }
  let drag = null;
  function currentOffset(dialog) {
    return {
      x: parseFloat(dialog.dataset.dragX || "0"),
      y: parseFloat(dialog.dataset.dragY || "0")
    };
  }
  function onPointerDown(e) {
    if (e.button !== 0 || !(e.target instanceof Element)) return;
    const header = e.target.closest(".modal-header");
    if (!header) return;
    if (e.target.closest("button, a, input, select, textarea, .close, .btn-close")) return;
    const dialog = (
      /** @type {HTMLElement | null} */
      header.closest(".modal-dialog")
    );
    if (!dialog) return;
    const { x, y } = currentOffset(dialog);
    drag = { dialog, startX: e.clientX, startY: e.clientY, baseX: x, baseY: y };
    document.body.style.userSelect = "none";
    e.preventDefault();
  }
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
  function resetPosition(e) {
    const modal = e.target;
    if (!(modal instanceof Element)) return;
    const dialog = (
      /** @type {HTMLElement | null} */
      modal.querySelector(".modal-dialog")
    );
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
  initI18n();
  initModalDrag();
  exposeGlobals(
    notificationControl,
    ajaxControl
  );
  initLoginPage();
})();
//# sourceMappingURL=omnidb.login.js.map

// @ts-check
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
import { cancelAjax, execAjax, v_cancel_button } from './ajax_control.js'
import { checkSessionMessage, showAlert } from './notification_control.js'
import { t } from './i18n.js'
import { createCredential, getAssertion, passkeysSupported, passkeysUsable } from './passkeys.js'

/**
 * Marks the field's wrapper empty or not, which is what the label animation and
 * the red outline are driven from.
 *
 * @param {HTMLInputElement | null} field
 */
export function validateField(field) {
  if (!field) return
  const parent = field.parentElement
  if (!parent) return
  if (field.value !== null && field.value !== '') {
    parent.classList.remove('isEmpty')
  } else {
    parent.classList.add('isEmpty')
  }
}

/** @returns {HTMLInputElement} */
const userField = () => /** @type {HTMLInputElement} */ (document.getElementById('txt_user'))
/** @returns {HTMLInputElement} */
const pwdField = () => /** @type {HTMLInputElement} */ (document.getElementById('txt_pwd'))

/**
 * Marks every empty field and reports whether any was.
 *
 * The original wrote `{el: field, val: field.value}` objects and then tested the
 * *object* against null and '', which is never true -- so it marked nothing and
 * always reported no errors, and sign-in went ahead with empty fields for the
 * server to reject. The fields themselves are tested now.
 */
function markEmptyFields() {
  let anyEmpty = false
  for (const field of [userField(), pwdField()]) {
    if (!field || field.value === '') anyEmpty = true
    validateField(field)
  }
  return anyEmpty
}

/**
 * The ?connect= database URL the login page was opened with. It is taken out
 * of the address bar at startup (it may carry a password, which must not
 * linger in the browser history) and kept here until sign-in succeeds.
 * @type {string | null}
 */
let pendingConnectURL = null

/**
 * Goes to the workspace after a successful sign-in. A database URL the login
 * page was opened with (?connect=) rides along, and the workspace then opens it.
 */
function openWorkspace() {
  const connect = pendingConnectURL
  const query = connect ? '?connect=' + encodeURIComponent(connect) : ''
  window.open(v_url_folder + '/workspace/' + query, '_self')
}

/** @type {AbortController | null} */
let conditionalAbort = null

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
    conditionalAbort.abort()
    conditionalAbort = null
  }
  const quiet = () => {}
  execAjax(
    '/passkey/login/begin',
    '{}',
    async (begin) => {
      const abort = new AbortController()
      if (conditional) conditionalAbort = abort
      let credential
      try {
        credential = await getAssertion(begin.v_data.options, { conditional, signal: abort.signal })
      } catch (_) {
        return // dismissed, superseded by the button, or no authenticator
      }
      if (conditional) conditionalAbort = null
      execAjax(
        '/passkey/login/finish',
        JSON.stringify({ session_id: begin.v_data.session_id, credential }),
        (ret) => {
          if (ret.v_data === 0) openWorkspace()
          else showAlert(t('passkey.error.failed'))
        },
        (ret) => {
          showAlert(ret.v_data)
          startConditionalPasskeySignIn()
        },
        'box',
      )
    },
    conditional ? quiet : null,
    'box',
    false,
    null,
    conditional ? quiet : false,
  )
}

/**
 * Invitation mode: the page was opened from an invitation link
 * (/omnidb_login/#invite=TOKEN). The fragment is taken out of the address bar
 * at once; the sign-in form gives way to "create your passkey".
 * @param {string} token
 */
function startInvite(token) {
  execAjax(
    '/invite/info',
    JSON.stringify({ token }),
    (info) => {
      for (const el of document.querySelectorAll('.omnidb__login__input-wrapper, #bt_sign_in, #bt_passkey_sign_in')) {
        /** @type {HTMLElement} */ (el).style.display = 'none'
      }
      const block = /** @type {HTMLElement} */ (document.getElementById('invite_block'))
      block.style.display = ''
      const text = /** @type {HTMLElement} */ (document.getElementById('invite_text'))
      text.textContent = t('login.invite_welcome', { name: info.v_data.username })
      const button = /** @type {HTMLButtonElement} */ (document.getElementById('bt_invite_register'))
      if (!passkeysUsable()) {
        // WebAuthn needs HTTPS (or localhost).
        const hint = /** @type {HTMLElement} */ (document.getElementById('invite_hint'))
        hint.textContent = passkeysSupported() ? t('login.invite_https') : t('settings.passkeys.unsupported')
        hint.style.display = ''
        button.disabled = true
        return
      }
      button.addEventListener('click', () => acceptInvite(token))
    },
    (err) => showAlert(err.v_data),
  )
}

/** @param {string} token */
function acceptInvite(token) {
  execAjax(
    '/invite/register/begin',
    JSON.stringify({ token }),
    async (begin) => {
      let credential
      try {
        credential = await createCredential(begin.v_data.options)
      } catch (e) {
        if (!(e instanceof DOMException) || (e.name !== 'NotAllowedError' && e.name !== 'AbortError')) {
          showAlert(t('passkey.error.failed'))
        }
        return
      }
      execAjax(
        '/invite/register/finish',
        JSON.stringify({
          token,
          session_id: begin.v_data.session_id,
          name: t('settings.passkeys.default_name'),
          credential,
        }),
        (ret) => {
          if (ret.v_data === 0) openWorkspace()
          else showAlert(t('passkey.error.failed'))
        },
        null,
        'box',
      )
    },
    null,
    'box',
    false,
  )
}

/** Background "passkeys in the username autofill" sign-in, where supported. */
async function startConditionalPasskeySignIn() {
  try {
    if (!(await PublicKeyCredential.isConditionalMediationAvailable?.())) return
  } catch (_) {
    return
  }
  passkeySignIn(true)
}

export function signIn() {
  const user = userField()
  const pwd = pwdField()
  user.blur()
  pwd.blur()

  if (markEmptyFields()) return

  execAjax(
    '/sign_in/',
    JSON.stringify({ p_username: user.value, p_pwd: pwd.value }),
    function (p_return) {
      if (p_return.v_data >= 0) {
        openWorkspace()
      } else if (p_return.v_data == -2) {
        showAlert(t('login.invalid_token'))
      } else if (p_return.v_data == -3) {
        // Correct password, but the account must sign in with a passkey.
        // Browsers only offer WebAuthn on HTTPS and localhost, so on plain
        // HTTP say where to go instead.
        showAlert(
          t('login.passkey_required') + (window.isSecureContext ? '' : ' ' + t('login.passkey_required_https')),
        )
      } else {
        showAlert(t('login.invalid_credentials'))
      }
    },
    null,
    'box',
  )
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
export function initLoginPage() {
  const startURL = new URL(window.location.href)
  pendingConnectURL = startURL.searchParams.get('connect')
  if (pendingConnectURL !== null) {
    startURL.searchParams.delete('connect')
    window.history.replaceState(null, '', startURL.pathname + startURL.search + startURL.hash)
  }

  checkSessionMessage()
  markEmptyFields()

  for (const field of [userField(), pwdField()]) {
    if (!field) continue
    field.addEventListener('change', () => validateField(field))
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') signIn()
    })
  }

  const signInButton = document.getElementById('bt_sign_in')
  if (signInButton) signInButton.addEventListener('click', () => signIn())

  const inviteToken = new URLSearchParams(window.location.hash.slice(1)).get('invite')
  if (inviteToken) {
    window.history.replaceState(null, '', startURL.pathname + startURL.search)
    startInvite(inviteToken)
  }

  const passkeyButton = document.getElementById('bt_passkey_sign_in')
  if (passkeyButton && passkeysSupported()) {
    passkeyButton.style.display = ''
    passkeyButton.addEventListener('click', () => passkeySignIn(false))
    if (!inviteToken) startConditionalPasskeySignIn()
  }

  // Replaces the onclick="cancelAjax()" attribute on the loading overlay's
  // Cancel button. workspace.html's copy is bound from early.js, for the reason
  // explained there.
  if (v_cancel_button) {
    v_cancel_button.addEventListener('click', cancelAjax)
  }
}

// @ts-check
/**
 * Settings > Passkeys pane and the one-time "add a passkey" prompt after
 * sign-in. Server mode only (the pane is not rendered in the desktop app).
 * WebAuthn plumbing is in passkeys.js; endpoints are go-server/passkeys.go.
 */
import { execAjax } from "./ajax_control_bridge.js";
import { showAlert, showConfirm } from "./notification_control.js";
import { t } from "./i18n.js";
import { createCredential, passkeysSupported, passkeysUsable } from "./passkeys.js";

/**
 * Registers a new passkey for the signed-in user.
 * @param {string} name
 * @param {() => void} onDone
 */
export function registerPasskey(name, onDone) {
  execAjax('/passkey/register/begin', '{}', async (begin) => {
    let credential
    try {
      credential = await createCredential(begin.v_data.options)
    } catch (e) {
      // The user dismissing the browser's prompt is not an error worth a dialog.
      if (!(e instanceof DOMException) || (e.name !== 'NotAllowedError' && e.name !== 'AbortError')) {
        showAlert(t('passkey.error.failed'))
      }
      return
    }
    execAjax(
      '/passkey/register/finish',
      JSON.stringify({ session_id: begin.v_data.session_id, name, credential }),
      () => {
        onDone()
      },
    )
  })
}

/** @param {string} iso */
function formatTime(iso) {
  const d = new Date(iso)
  return isNaN(d.getTime()) ? iso : d.toLocaleString()
}

/** Fills Settings > Passkeys with the user's passkeys. */
export function loadPasskeysPane() {
  const hint = document.getElementById('passkeys_support_hint')
  const addRow = document.getElementById('passkeys_add_row')
  if (hint) {
    hint.textContent = !passkeysSupported()
      ? t('settings.passkeys.unsupported')
      : !window.isSecureContext
        ? t('settings.passkeys.insecure')
        : ''
    hint.style.display = hint.textContent ? '' : 'none'
  }
  if (addRow) addRow.style.display = passkeysUsable() ? '' : 'none'

  execAjax(
    '/passkey/list',
    '{}',
    (ret) => {
      const body = document.getElementById('passkeys_list_body')
      if (!body) return
      body.replaceChildren()
      /** @type {{id: number, name: string, created_at: string, last_used_at: string | null}[]} */
      const list = ret.v_data.passkeys || []
      const empty = document.getElementById('passkeys_empty')
      if (empty) empty.style.display = list.length ? 'none' : ''
      const enforced = document.getElementById('passkeys_enforced_note')
      if (enforced) enforced.style.display = list.length && ret.v_data.required ? '' : 'none'
      for (const p of list) {
        const tr = document.createElement('tr')
        for (const text of [
          p.name,
          formatTime(p.created_at),
          p.last_used_at ? formatTime(p.last_used_at) : t('settings.passkeys.never'),
        ]) {
          const td = document.createElement('td')
          td.textContent = text
          tr.appendChild(td)
        }
        const act = document.createElement('td')
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'btn btn-sm btn-danger'
        btn.textContent = t('settings.passkeys.remove')
        btn.addEventListener('click', () =>
          showConfirm(t('settings.passkeys.remove_confirm', { name: p.name }), () =>
            execAjax('/passkey/delete', JSON.stringify({ id: p.id }), () => loadPasskeysPane()),
          ),
        )
        act.appendChild(btn)
        tr.appendChild(act)
        body.appendChild(tr)
      }
    },
    null,
    'box',
    false,
  )
}

/** The "Add passkey" button on the Settings pane. */
export function addPasskeyFromPane() {
  const input = /** @type {HTMLInputElement | null} */ (document.getElementById('passkeys_name'))
  const name = (input && input.value.trim()) || t('settings.passkeys.default_name')
  registerPasskey(name, () => {
    if (input) input.value = ''
    loadPasskeysPane()
  })
}

const PROMPT_DISMISSED_KEY = 'omnidb_passkey_prompt_dismissed'

/**
 * After sign-in, once: offers to add a passkey to a user who has none. Server
 * mode only, and only where the browser can actually create one.
 * @param {() => void} openPane switches to Settings > Passkeys
 */
export function maybePromptForPasskey(openPane) {
  if (!passkeysUsable()) return
  try {
    if (localStorage.getItem(PROMPT_DISMISSED_KEY) === '1') return
  } catch (_) {
    return
  }
  execAjax(
    '/passkey/list',
    '{}',
    (ret) => {
      if ((ret.v_data.passkeys || []).length) return
      showConfirm(
        t('settings.passkeys.prompt'),
        () => openPane(),
        () => {
          try {
            localStorage.setItem(PROMPT_DISMISSED_KEY, '1')
          } catch (_) {
            /* private mode: ask again next time */
          }
        },
      )
    },
    () => {},
    'box',
    false,
    null,
    () => {},
  )
}

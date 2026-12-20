// @ts-check
/**
 * Event bindings for the static markup in workspace.html, plus the delegated
 * dispatcher used by markup that is generated as a string somewhere else.
 *
 * Every entry below replaces an `on*=` attribute that used to sit on the
 * element. Those attributes are evaluated against the global scope, which is
 * the last thing keeping the legacy-globals bridge alive -- and the reason this
 * frontend cannot adopt a Content-Security-Policy without `unsafe-inline`.
 * Handlers here are ordinary imports instead, so a rename that breaks one is a
 * build error rather than a click that silently does nothing.
 *
 * Order does not matter: it is imported from main.js, whose <script> tag sits
 * below all of this markup, so every element already exists.
 */
import {
  connectSelectedConnection,
  deleteGroup,
  deleteSelectedConnection,
  grantAWSConfigAccess,
  groupChange,
  handlePgpassImportFileChosen,
  importConnectionsFromPgpass,
  manageGroup,
  manageGroupSave,
  newConnection,
  newGroup,
  renameGroup,
  saveConnection,
  connectWithoutSaving,
  testConnection,
  toggleConnectionsPublic,
  updateAWSIAMFields,
  updateOAuthFields,
  oauthPresetChanged,
  updateConnectionKey,
  updateModalEditConnectionState,
} from './connections.js'
import {
  changeInterfaceFontSize,
  changeLanguagePreference,
  changePassword,
  changeTheme,
  debouncedPersistConfigUser,
  persistConfigUser,
  selectSettingsCategory,
  setAllAutocompleteTypeCheckboxes,
  showWebsite,
  updateFontSizeLabel,
  updateIndentUnit,
  updatePasswordButtonState,
} from './header_actions.js'
import { v_openExternalUrl } from './tab_functions/website_tab.js'
import { deleteRowEditData } from './tree_context_functions/edit_data.js'
import { startTutorial } from './tutorial_functions/tutorial.js'
import { listUsers } from './users.js'
import { addPasskeyFromPane, loadPasskeysPane } from './passkeys_settings.js'
import { connectedUsersAction } from './workspace.js'

// --- delegated actions, for markup this file cannot reach -------------------
//
// Most converted handlers are bound where their markup is written. Some cannot
// be: a tutorial step's buttons are authored in tutorial.js but injected by
// omnis-control.js, and a grid's row-action icon is authored as cell *data* and
// re-rendered by the grid whenever it likes. Those elements carry
//
//     data-omnidb-action="start-tutorial" data-omnidb-arg="connection_tab"
//
// instead of an `on*=` attribute, and the one listener below resolves the action
// name against the table. A name that is not in the table does nothing, so this
// is an allowlist and not an eval -- the same shape workspace.js's
// v_connected_users_action_whitelist already uses for its own row actions.
//
// One listener on `document`, installed once, so it also catches markup
// injected long after this module ran.

/** @param {Element} el */
const arg = (el) => el.getAttribute('data-omnidb-arg')
/** @param {Element} el */
const numArg = (el) => parseInt(el.getAttribute('data-omnidb-id') || '', 10)

/** @type {Record<string, (el: Element, event: Event) => void>} */
const DELEGATED_CLICK = {
  'start-tutorial': (el) => startTutorial(arg(el)),

  // Edit data's row-action column. deleteRowEditData takes no arguments -- it
  // reads the grid's selected row, and VirtualGrid's own mousedown handler on
  // the cell has already selected it by the time this click lands.
  'edit-data-delete-row': () => deleteRowEditData(),

  // The Connected Users grid's row action (Terminate backend and friends).
  // The row index is baked in at render time, exactly as the attribute did
  // it; connectedUsersAction resolves the function name against its own
  // allowlist.
  'connected-users-action': (el) => connectedUsersAction(numArg(el), arg(el)),

  // Welcome section's "Useful stuff" links (outer_welcome_tab.js). A plain
  // `<a target="_blank">` is a silent no-op inside the Wails desktop webview,
  // so these go through the same external-link relay as the About dialog's
  // OmniDB/GitHub links and the tree's "Doc: ..." menu items.
  'open-external-url': (el) => v_openExternalUrl(arg(el)),
}

document.addEventListener('click', (event) => {
  const target = event.target
  if (!(target instanceof Element)) return
  const el = target.closest('[data-omnidb-action]')
  if (!el) return
  const handler = DELEGATED_CLICK[el.getAttribute('data-omnidb-action') || '']
  if (!handler) return
  // Some of these markers sit on an `<a href="#">` for styling/focusability
  // (e.g. the Welcome section's links) rather than a real navigation target.
  event.preventDefault()
  handler(el, event)
})

/**
 * @param {string} id
 * @param {string} type
 * @param {(e: Event) => void} handler
 */
function bind(id, type, handler) {
  const el = document.getElementById(id)
  // Missing is legitimate: the template wraps the Users and Sign out links in
  // `{% if not desktop_mode %}`, so the desktop build never renders them.
  if (el) el.addEventListener(type, handler)
}

/**
 * @param {string} selector
 * @param {string} type
 * @param {(e: Event) => void} handler
 */
function bindAll(selector, type, handler) {
  document.querySelectorAll(selector).forEach((el) => el.addEventListener(type, handler))
}

// --- settings: account (superuser-only "Manage Users" tab) -----------------
//
// Username/version/Sign out moved to the Account icon at the bottom of the
// vertical section nav (see section_switcher.js) -- not present in this
// file's static markup, so nothing to bind here for those.
bind('button_open_users', 'click', () => listUsers())

// --- settings: passkeys (server mode only; not rendered in the desktop app) --
bind('settings_category_passkeys', 'click', () => loadPasskeysPane())
bind('button_add_passkey', 'click', () => addPasskeyFromPane())

// --- connections section (sidebar + group toolbar) --------------------------
bind('button_new_connection', 'click', () => newConnection())
bind('button_delete_connection', 'click', () => deleteSelectedConnection())
bind('button_import_pgpass_connections', 'click', () => importConnectionsFromPgpass())
bind('connections_pgpass_import_input', 'change', handlePgpassImportFileChosen)
bind('group_selector', 'change', (e) => groupChange(/** @type {HTMLSelectElement} */ (e.target).value))
bind('button_new_group', 'click', () => newGroup())
bind('button_group_rename', 'click', () => renameGroup())
bind('button_group_manage', 'click', () => manageGroup())
bind('button_group_delete', 'click', () => deleteGroup())
bind('button_manage_group_save', 'click', () => manageGroupSave())
bind('conn_list_public', 'change', () => toggleConnectionsPublic())

// --- connections section: selected connection's detail form ----------------
//
// updateModalEditConnectionState reads e.target.id to decide which half of the
// form to enable, so it gets the event itself rather than a wrapper.
for (const id of [
  'conn_form_type',
  'conn_form_server',
  'conn_form_port',
  'conn_form_database',
  'conn_form_user',
  'conn_form_connstring',
  'conn_form_use_tunnel',
  'conn_form_ssh_server',
  'conn_form_ssh_port',
  'conn_form_ssh_user',
  'conn_form_use_aws_iam',
  'conn_form_aws_access_key_id',
  'conn_form_read_only',
]) {
  bind(id, 'input', updateModalEditConnectionState)
}
bind('conn_form_aws_credentials', 'change', () => updateAWSIAMFields())
bind('conn_form_use_oauth', 'input', () => updateOAuthFields('oauth'))
bind('conn_form_oauth_preset', 'change', () => oauthPresetChanged())
bind('conn_form_oauth_mode', 'change', () => {
  const preset = document.getElementById('conn_form_oauth_preset')
  if (preset instanceof HTMLSelectElement) preset.value = 'custom'
  updateOAuthFields()
})
for (const id of [
  'conn_form_oauth_delivery',
  'conn_form_oauth_command',
  'conn_form_oauth_token_url',
  'conn_form_oauth_client_id',
  'conn_form_oauth_scope',
]) {
  bind(id, 'input', () => {
    const preset = document.getElementById('conn_form_oauth_preset')
    if (preset instanceof HTMLSelectElement) preset.value = 'custom'
  })
}
bind('conn_form_aws_grant_button', 'click', () => grantAWSConfigAccess())
bind('conn_form_ssh_password', 'input', updateConnectionKey)
bind('conn_form_ssh_key_input', 'change', updateConnectionKey)
bind('conn_form_button_connect', 'click', () => connectSelectedConnection())
bind('conn_form_button_test_connection', 'click', () => testConnection())
bind('conn_form_button_save_connection', 'click', () => saveConnection())
bind('conn_form_button_connect_once', 'click', () => connectWithoutSaving())

// --- about modal -----------------------------------------------------------
bind('about_link_website', 'click', () => showWebsite('OmniDB', 'https://www.omnidb.net'))
bind('about_link_github', 'click', () => showWebsite('GitHub', 'https://github.com/heptau/omnidb'))

// --- settings: sidebar category switcher ------------------------------------
bindAll('.omnidb__settings__list-item', 'click', (e) =>
  selectSettingsCategory(/** @type {HTMLElement} */ (e.currentTarget).getAttribute('data-category')),
)

// --- settings: appearance ----------------------------------------------------
bindAll('input[name="theme_preference"]', 'change', (e) => {
  changeTheme(/** @type {HTMLInputElement} */ (e.target).value)
  persistConfigUser()
})
// "input" keeps the "12" label live while dragging; the heavier editor-wide
// resize + auto-save only run once the drag commits, on "change".
bind('sel_interface_font_size', 'input', (e) =>
  updateFontSizeLabel(/** @type {HTMLInputElement} */ (e.target).value),
)
bind('sel_interface_font_size', 'change', (e) => {
  changeInterfaceFontSize(/** @type {HTMLInputElement} */ (e.target).value)
  persistConfigUser()
})
bind('sel_language', 'change', (e) => changeLanguagePreference(/** @type {HTMLInputElement} */ (e.target).value))

// --- settings: export --------------------------------------------------------
bind('sel_csv_encoding', 'change', () => persistConfigUser())
bind('txt_csv_delimiter', 'input', () => debouncedPersistConfigUser())

// --- settings: autocomplete ---------------------------------------------------
// The `return false;` these carried is why they get preventDefault -- they are
// `<a href="#">` and the fragment jump would scroll the pane.
bind('link_autocomplete_all', 'click', (e) => {
  e.preventDefault()
  setAllAutocompleteTypeCheckboxes(true)
  persistConfigUser()
})
bind('link_autocomplete_none', 'click', (e) => {
  e.preventDefault()
  setAllAutocompleteTypeCheckboxes(false)
  persistConfigUser()
})
bindAll('input[name="autocomplete_type"]', 'change', () => persistConfigUser())

// --- settings: formatting ------------------------------------------------------
bindAll('input[name="indent_char"], input[name="indent_size"]', 'change', () => {
  updateIndentUnit()
  persistConfigUser()
})
bindAll('input[name="comma_style"]', 'change', (e) => {
  v_comma_style = /** @type {HTMLInputElement} */ (e.target).value
  persistConfigUser()
})
bindAll('input[name="keyword_case"]', 'change', (e) => {
  v_keyword_case = /** @type {HTMLInputElement} */ (e.target).value
  persistConfigUser()
})
bindAll('input[name="sql_layout"]', 'change', (e) => {
  v_sql_layout = /** @type {HTMLInputElement} */ (e.target).value
  persistConfigUser()
})
bindAll('input[name="sql_logical_operator"]', 'change', (e) => {
  v_sql_logical_operator = /** @type {HTMLInputElement} */ (e.target).value
  persistConfigUser()
})
bind('txt_ruler_column', 'input', () => debouncedPersistConfigUser())

// --- settings: password -- the one field that keeps an explicit action ------
bind('button_change_password', 'click', () => changePassword())
bind('txt_new_pwd', 'input', () => updatePasswordButtonState())
bind('txt_confirm_new_pwd', 'input', () => updatePasswordButtonState())

// The loading overlay's Cancel button is bound in early.js, not here -- see the
// comment there. It can still abort requests started from this bundle: every
// file here imports execAjax from ajax_control_bridge.js, which forwards to
// early.js's instance instead of bundling its own.

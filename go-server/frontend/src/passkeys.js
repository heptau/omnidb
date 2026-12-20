// @ts-check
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
  const pad = '='.repeat((4 - (s.length % 4)) % 4)
  const bin = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out.buffer
}

/** @param {ArrayBuffer | null | undefined} buf */
function bufferToB64url(buf) {
  if (!buf) return ''
  let bin = ''
  for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** True when this browser can do passkeys at all (it also needs HTTPS or localhost). */
export function passkeysSupported() {
  return typeof window.PublicKeyCredential !== 'undefined' && !!navigator.credentials
}

/** WebAuthn is only exposed on HTTPS and localhost. */
export function passkeysUsable() {
  return passkeysSupported() && window.isSecureContext
}

/**
 * @param {any} descriptors
 * @returns {PublicKeyCredentialDescriptor[]}
 */
function decodeDescriptors(descriptors) {
  return (descriptors || []).map((/** @type {any} */ d) => ({ ...d, id: b64urlToBuffer(d.id) }))
}

/**
 * Asks the authenticator to create a passkey.
 * @param {any} options the server's `options` ({publicKey: ...})
 */
export async function createCredential(options) {
  const pk = options.publicKey
  const cred = /** @type {PublicKeyCredential | null} */ (
    await navigator.credentials.create({
      publicKey: {
        ...pk,
        challenge: b64urlToBuffer(pk.challenge),
        user: { ...pk.user, id: b64urlToBuffer(pk.user.id) },
        excludeCredentials: decodeDescriptors(pk.excludeCredentials),
      },
    })
  )
  if (!cred) throw new Error('no credential')
  const resp = /** @type {AuthenticatorAttestationResponse} */ (cred.response)
  return {
    id: cred.id,
    rawId: bufferToB64url(cred.rawId),
    type: cred.type,
    authenticatorAttachment: cred.authenticatorAttachment || undefined,
    clientExtensionResults: cred.getClientExtensionResults(),
    response: {
      clientDataJSON: bufferToB64url(resp.clientDataJSON),
      attestationObject: bufferToB64url(resp.attestationObject),
      transports: resp.getTransports ? resp.getTransports() : [],
    },
  }
}

/**
 * Asks the authenticator for an assertion (sign-in).
 * @param {any} options the server's `options` ({publicKey: ...})
 * @param {{ conditional?: boolean, signal?: AbortSignal }} [opts]
 */
export async function getAssertion(options, opts = {}) {
  const pk = options.publicKey
  /** @type {any} */
  const request = {
    publicKey: {
      ...pk,
      challenge: b64urlToBuffer(pk.challenge),
      allowCredentials: decodeDescriptors(pk.allowCredentials),
    },
    signal: opts.signal,
  }
  if (opts.conditional) request.mediation = 'conditional'
  const cred = /** @type {PublicKeyCredential | null} */ (await navigator.credentials.get(request))
  if (!cred) throw new Error('no credential')
  const resp = /** @type {AuthenticatorAssertionResponse} */ (cred.response)
  return {
    id: cred.id,
    rawId: bufferToB64url(cred.rawId),
    type: cred.type,
    authenticatorAttachment: cred.authenticatorAttachment || undefined,
    clientExtensionResults: cred.getClientExtensionResults(),
    response: {
      clientDataJSON: bufferToB64url(resp.clientDataJSON),
      authenticatorData: bufferToB64url(resp.authenticatorData),
      signature: bufferToB64url(resp.signature),
      userHandle: bufferToB64url(resp.userHandle),
    },
  }
}

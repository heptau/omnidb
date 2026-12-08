// @ts-check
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
let drag = null

/** @param {HTMLElement} dialog */
function currentOffset(dialog) {
  return {
    x: parseFloat(dialog.dataset.dragX || '0'),
    y: parseFloat(dialog.dataset.dragY || '0'),
  }
}

/** @param {PointerEvent} e */
function onPointerDown(e) {
  if (e.button !== 0 || !(e.target instanceof Element)) return
  const header = e.target.closest('.modal-header')
  if (!header) return
  // Leave the close button and any control placed in a header alone.
  if (e.target.closest('button, a, input, select, textarea, .close, .btn-close')) return
  const dialog = /** @type {HTMLElement | null} */ (header.closest('.modal-dialog'))
  if (!dialog) return
  const { x, y } = currentOffset(dialog)
  drag = { dialog, startX: e.clientX, startY: e.clientY, baseX: x, baseY: y }
  document.body.style.userSelect = 'none'
  e.preventDefault()
}

/** @param {PointerEvent} e */
function onPointerMove(e) {
  if (!drag) return
  // The button was released outside the window, where no pointerup reaches
  // the page: end the drag instead of letting the dialog follow the mouse.
  if ((e.buttons & 1) === 0) {
    endDrag()
    return
  }
  const { dialog } = drag
  let x = drag.baseX + e.clientX - drag.startX
  let y = drag.baseY + e.clientY - drag.startY

  // Keep the title bar reachable: clamp so the header can't leave the viewport.
  const rect = dialog.getBoundingClientRect()
  const cur = currentOffset(dialog)
  const naturalLeft = rect.left - cur.x
  const naturalTop = rect.top - cur.y
  const margin = 40
  x = Math.min(Math.max(x, margin - rect.width - naturalLeft), window.innerWidth - margin - naturalLeft)
  y = Math.min(Math.max(y, -naturalTop), window.innerHeight - 28 - naturalTop)

  dialog.dataset.dragX = String(x)
  dialog.dataset.dragY = String(y)
  dialog.style.translate = `${x}px ${y}px`
}

function endDrag() {
  if (!drag) return
  drag = null
  document.body.style.userSelect = ''
}

/** @param {Event} e */
function resetPosition(e) {
  const modal = e.target
  if (!(modal instanceof Element)) return
  const dialog = /** @type {HTMLElement | null} */ (modal.querySelector('.modal-dialog'))
  if (!dialog) return
  dialog.style.translate = ''
  delete dialog.dataset.dragX
  delete dialog.dataset.dragY
}

export function initModalDrag() {
  document.addEventListener('pointerdown', onPointerDown)
  document.addEventListener('pointermove', onPointerMove)
  document.addEventListener('pointerup', endDrag)
  document.addEventListener('pointercancel', endDrag)
  document.addEventListener('hidden.bs.modal', resetPosition)
}

// Overlays: Bottom-Sheet, Bestätigungsdialog und Toast-Meldungen.
import { h, clear, append } from '../dom.js';

let overlayRoot = null;
const stack = [];

function root() {
  if (!overlayRoot || !overlayRoot.isConnected || overlayRoot.ownerDocument !== document) {
    overlayRoot = h('div', { id: 'overlay-root' });
    document.body.append(overlayRoot);
  }
  return overlayRoot;
}

/** Öffnet ein modales Overlay. Escape oder Tippen auf den Hintergrund schließt es. */
export function openOverlay({ kind = 'sheet', label = 'Dialog', build, onClose }) {
  const previousFocus = document.activeElement;
  const panel = h('div', { class: `panel panel-${kind}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': label, tabindex: '-1' });
  const backdrop = h('div', { class: `backdrop backdrop-${kind}` }, panel);
  let closed = false;

  const api = {
    el: panel,
    close(result) {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      backdrop.remove();
      const i = stack.indexOf(api); if (i >= 0) stack.splice(i, 1);
      document.body.classList.toggle('no-scroll', stack.length > 0);
      if (onClose) onClose(result);
      if (previousFocus && previousFocus.focus) previousFocus.focus();
    },
  };
  const onKey = (ev) => { if (ev.key === 'Escape' && stack[stack.length - 1] === api) api.close(false); };
  backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) api.close(false); });
  document.addEventListener('keydown', onKey);

  build(panel, api);
  root().append(backdrop);
  stack.push(api);
  document.body.classList.add('no-scroll');
  panel.focus();
  return api;
}

export function closeAllOverlays() {
  while (stack.length) stack[stack.length - 1].close(false);
}

/**
 * Bestätigungsdialog. Mit requireText muss der Nutzer ein Wort eintippen (für gefährliche Aktionen).
 * @returns {Promise<boolean>}
 */
export function confirmDialog({ title, text, confirmLabel = 'OK', cancelLabel = 'Abbrechen', danger = false, requireText = null }) {
  return new Promise((resolve) => {
    openOverlay({
      kind: 'dialog',
      label: title,
      onClose: (r) => resolve(r === true),
      build(panel, api) {
        const input = requireText ? h('input', { class: 'input', type: 'text', autocomplete: 'off', 'aria-label': `Zum Bestätigen ${requireText} eingeben`, placeholder: requireText }) : null;
        const ok = h('button', { class: ['btn', danger ? 'btn-danger' : 'btn-primary'], type: 'button', text: confirmLabel, disabled: !!requireText, on: { click: () => api.close(true) } });
        if (input) input.addEventListener('input', () => { ok.disabled = input.value.trim() !== requireText; });
        append(panel, [
          h('h2', { class: 'dialog-title', text: title }),
          h('p', { class: 'dialog-text', text }),
          input,
          h('div', { class: 'dialog-actions' },
            h('button', { class: 'btn', type: 'button', text: cancelLabel, on: { click: () => api.close(false) } }),
            ok),
        ]);
      },
    });
  });
}

let toastHost = null;
/** Kurze Meldung unten am Bildschirm, optional mit Aktion. */
export function toast(message, { action = null, type = 'info', duration = 3500 } = {}) {
  if (!toastHost || !toastHost.isConnected || toastHost.ownerDocument !== document) {
    toastHost = h('div', { class: 'toast-host', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastHost);
  }
  const el = h('div', { class: ['toast', `toast-${type}`] }, h('span', { text: message }));
  if (action) el.append(h('button', { class: 'btn btn-small', type: 'button', text: action.label, on: { click: () => { action.fn(); el.remove(); } } }));
  toastHost.append(el);
  if (duration > 0) setTimeout(() => el.remove(), duration);
  return el;
}

export function progressBar(percent, label) {
  const fill = h('div', { class: 'progress-fill' });
  fill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  return h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(Math.round(percent)), 'aria-label': label || 'Fortschritt' }, fill);
}

export { clear };

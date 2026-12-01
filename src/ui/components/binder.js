// Sammelordner-Optik: Kartenraster liegen in einem Binder mit Ringen und Kartentaschen.
// Der Binder ist Teil des Inhalts und scrollt mit. Optional mit Set-Logo als Hintergrund.
import { h, cssUrl } from '../dom.js';

export function binder({ logo = null, title = null } = {}, ...content) {
  const pages = h('div', { class: 'binder-pages' }, ...content);
  const el = h('div', { class: ['binder', logo && 'with-logo'] },
    h('div', { class: 'binder-rings', 'aria-hidden': 'true' }, h('span'), h('span'), h('span')),
    title ? h('div', { class: 'binder-label', text: title }) : null,
    pages);
  const url = logo ? cssUrl(logo) : null;
  if (url) el.style.setProperty('--binder-logo', url);
  return el;
}

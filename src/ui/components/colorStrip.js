// Farbübersicht eines Sets: je Farbe "gesammelt / gesamt" (jede Karte einmal, Varianten egal).
import { h } from '../dom.js';

export function colorDot(key) {
  return h('span', { class: `cdot c-${key}`, 'aria-hidden': 'true' });
}

/** @param {Array<{key,label,owned,total}>} breakdown  aus core/filters.js colorBreakdown() */
export function colorStrip(breakdown) {
  if (!breakdown || !breakdown.length) return null;
  return h('ul', { class: 'color-strip', 'aria-label': 'Gesammelt nach Farbe' }, breakdown.map((v) => h('li', {
    class: ['color-chip', v.owned === v.total ? 'done' : null],
    title: `${v.label}: ${v.owned} von ${v.total}`,
    'aria-label': `${v.label}: ${v.owned} von ${v.total}`,
  }, colorDot(v.key), h('span', { class: 'color-count', text: `${v.owned}/${v.total}` }))));
}

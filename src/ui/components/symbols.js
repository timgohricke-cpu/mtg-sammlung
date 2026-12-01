// Mana-Symbole als Bilder von Scryfall (svgs.scryfall.io). Unbekannte Symbole werden als Text gezeigt.
import { h } from '../dom.js';

const SYMBOL_RE = /^[A-Z0-9½∞]{1,4}$/;

export function symbolUrl(symbol) {
  const file = String(symbol).replace(/\//g, '').toUpperCase();
  return SYMBOL_RE.test(file) ? `https://svgs.scryfall.io/card-symbols/${file}.svg` : null;
}

/** Ein einzelnes Symbol, z. B. "W" oder "2/U". */
export function manaSymbol(symbol, { size = 18, label = null } = {}) {
  const src = symbolUrl(symbol);
  return src
    ? h('img', { class: 'mana', src, alt: `{${symbol}}`, title: label || `{${symbol}}`, width: String(size), height: String(size), referrerpolicy: 'no-referrer' })
    : h('span', { class: 'mana-text', text: `{${symbol}}` });
}

/** Wandelt eine Manakosten-Zeichenkette wie "{2}{U}{U} // {R}" in Symbole um. */
export function manaCost(cost, size = 16) {
  const out = h('span', { class: 'mana-cost', 'aria-label': cost || 'keine Manakosten' });
  if (!cost) return out;
  const re = /\{([^}]{1,6})\}|(\s*\/\/\s*)/g;
  let m;
  while ((m = re.exec(cost))) {
    if (m[1]) out.append(manaSymbol(m[1], { size }));
    else out.append(h('span', { class: 'mana-sep', text: ' // ' }));
  }
  return out;
}

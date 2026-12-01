// Karten-Identität: Zwei Drucke gelten nur dann als "dieselbe Karte", wenn ihr Regeltext
// tatsächlich identisch ist (Name, Manakosten, Typzeile, Oracle-Text, Stärke/Widerstand, Loyalität, Verteidigung –
// bei mehrseitigen Karten für jede Seite). Der Schlüssel wird aus diesem Text berechnet, nicht nur aus der Oracle-ID.

const FIELDS = ['name', 'mana_cost', 'type_line', 'oracle_text', 'power', 'toughness', 'loyalty', 'defense'];

function normalize(value) {
  if (value === undefined || value === null) return '';
  return String(value)
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .trim();
}

/** Baut den kanonischen Regeltext einer Karte (Rohdaten von Scryfall). */
export function canonicalRulesText(card) {
  if (!card || typeof card !== 'object') return '';
  const faces = Array.isArray(card.card_faces) && card.card_faces.length > 0 ? card.card_faces : null;
  // Bei manchen Layouts (z. B. Split) stehen Texte nur in den Seiten, bei anderen (z. B. Flip) zusätzlich oben.
  const parts = faces
    ? faces.map((f) => FIELDS.map((k) => normalize(f[k])).join('␟'))
    : [FIELDS.map((k) => normalize(card[k])).join('␟')];
  return parts.join('␞');
}

/** cyrb53 – schneller, deterministischer 53-Bit-Hash (synchron, keine Abhängigkeiten). */
export function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** Identitätsschlüssel einer Karte, z. B. "id-1a2b3c4d5e6f7". */
export function identityKey(card) {
  const text = canonicalRulesText(card);
  return 'id-' + cyrb53(text).toString(16).padStart(14, '0');
}

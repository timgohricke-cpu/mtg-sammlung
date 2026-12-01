// Deck-Datenmodell: anlegen, Karten ändern, prüfen/bereinigen (auch für Import und Backup).
import { isUuid, clampInt, safeText } from './security.js';
import { ZONES, FORMATS, rulesFor } from './formats.js';

const ID_RE = /^d-[0-9a-z-]{6,40}$/;

export function newDeckId(random = () => globalThis.crypto.randomUUID()) {
  return 'd-' + random();
}

export function newDeck({ name, format = 'standard', now = Date.now(), id = newDeckId() }) {
  return { id, name: cleanName(name), format: cleanFormat(format), cards: [], createdAt: now, updatedAt: now };
}

export function cleanName(name) {
  // eslint-disable-next-line no-control-regex
  const n = safeText(String(name ?? ''), 200).replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return n || 'Neues Deck';
}

function cleanFormat(f) {
  return typeof f === 'string' && /^[a-z]{2,20}$/.test(f) ? f : 'standard';
}

/** Bereinigt ein Deck aus unsicherer Quelle (Backup/Speicher). Gibt null zurück, wenn unbrauchbar. */
export function sanitizeDeck(raw) {
  if (!raw || typeof raw !== 'object' || !ID_RE.test(String(raw.id || ''))) return null;
  const cards = [];
  for (const c of Array.isArray(raw.cards) ? raw.cards.slice(0, 300) : []) {
    if (!c || typeof c !== 'object') continue;
    const identity = safeText(c.identity, 80);
    if (!/^id-[0-9a-f]{14}$/.test(identity)) continue;
    const zone = ZONES.includes(c.zone) ? c.zone : 'main';
    const qty = clampInt(c.qty, 0, 250);
    if (qty === 0) continue;
    const existing = cards.find((x) => x.identity === identity && x.zone === zone);
    if (existing) { existing.qty = Math.min(250, existing.qty + qty); continue; }
    cards.push({ identity, oracleId: isUuid(c.oracleId) ? c.oracleId : null, name: safeText(c.name, 200), qty, zone });
  }
  return {
    id: raw.id,
    name: cleanName(raw.name),
    format: cleanFormat(raw.format),
    cards,
    createdAt: clampInt(raw.createdAt, 0, 8.64e15),
    updatedAt: clampInt(raw.updatedAt, 0, 8.64e15),
  };
}

/** Ändert die Anzahl einer Karte in einer Zone (neues Deck-Objekt). */
export function changeCard(deck, card, zone, delta, now = Date.now()) {
  if (!ZONES.includes(zone)) throw new RangeError('Unbekannte Zone');
  const cards = deck.cards.map((c) => ({ ...c }));
  let entry = cards.find((c) => c.identity === card.identity && c.zone === zone);
  if (!entry) {
    if (delta <= 0) return deck;
    entry = { identity: card.identity, oracleId: card.oracleId || (card.standard && card.standard.oracleId) || null, name: card.name, qty: 0, zone };
    cards.push(entry);
  }
  entry.qty = Math.max(0, Math.min(250, entry.qty + delta));
  return { ...deck, cards: cards.filter((c) => c.qty > 0), updatedAt: now };
}

/** Setzt eine Karte als (einzigen) Commander; ein bisheriger Commander wandert ins Hauptdeck. */
export function setCommander(deck, card, now = Date.now()) {
  let next = { ...deck, cards: deck.cards.map((c) => (c.zone === 'commander' ? { ...c, zone: 'main' } : { ...c })) };
  next = changeCard(next, card, 'main', -250, now);
  next = changeCard(next, card, 'commander', 1, now);
  // Doppelte Hauptdeck-Einträge nach dem Verschieben zusammenfassen
  const merged = [];
  for (const c of next.cards) {
    const e = merged.find((m) => m.identity === c.identity && m.zone === c.zone);
    if (e) e.qty += c.qty; else merged.push(c);
  }
  return { ...next, cards: merged };
}

export function qtyIn(deck, identity, zone = null) {
  return deck.cards.filter((c) => c.identity === identity && (!zone || c.zone === zone)).reduce((s, c) => s + c.qty, 0);
}

export function deckSize(deck) {
  const r = rulesFor(deck.format);
  return deck.cards.filter((c) => c.zone === 'main' || (r.commander && c.zone === 'commander')).reduce((s, c) => s + c.qty, 0);
}

export const FORMAT_KEYS = Object.keys(FORMATS);

// Gemeinsame Live-Sammlung: reine Hilfsfunktionen (kein Netz, kein DOM) – vollständig testbar.
// Änderungen werden als Differenzen (+1/-1 je Finish) übertragen, damit gleichzeitige Änderungen
// zweier Personen nie verloren gehen. Der Server zählt zusammen und meldet den neuen Stand live zurück.
import { FINISHES } from './variants.js';
import { validEntry } from './schema.js';
import { BASIC_LANDS, sanitizeBasicCounts } from './basics.js';
import { clampInt, isUuid, safeText, isSetCode, safeImageUrl } from './security.js';

/** 32 gut unterscheidbare Zeichen (ohne 0/O, 1/I) → 16 Zeichen = 80 Bit Zufall. */
export const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 16;
export const MAX_PUSH_ITEMS = 200;
const MAX_DELTA = 9999;

export function newRoomCode(random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n))) {
  const bytes = random(ROOM_CODE_LENGTH);
  let out = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) out += ROOM_ALPHABET[bytes[i] % 32]; // 256 % 32 = 0 → gleichverteilt
  return out;
}

/** Eingabe → 16 Zeichen oder null. Leerzeichen/Bindestriche egal, Groß/klein egal. */
export function normalizeRoomCode(input) {
  if (typeof input !== 'string' || input.length > 80) return null;
  const s = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length !== ROOM_CODE_LENGTH) return null;
  for (const ch of s) if (!ROOM_ALPHABET.includes(ch)) return null;
  return s;
}

export const formatRoomCode = (code) => (String(code).match(/.{1,4}/g) || []).join('-');

/**
 * Einladungslink: Code (und ggf. Server-Adresse + öffentlicher Schlüssel) stehen hinter dem #,
 * werden also nie an einen Webserver gesendet. Wer eingeladen wird, muss so nichts einrichten.
 */
export function inviteLink(baseUrl, code, server = null) {
  const u = new URL(baseUrl);
  const s = validServerConfig(server);
  const ref = s ? s.url.slice(8, -'.supabase.co'.length) : null;
  u.hash = `#/verbinden/${formatRoomCode(code)}${ref ? `/${ref}/${s.key}` : ''}`;
  u.search = '';
  return u.toString();
}

/** Server aus einem Einladungslink (ref + Schlüssel) – geprüft wie eine Eingabe. */
export const serverFromInvite = (ref, key) => (ref && key ? validServerConfig({ url: `https://${ref}.supabase.co`, key }) : null);

/** Supabase-Projekt: nur https://<ref>.supabase.co und ein öffentlicher (anon/publishable) Schlüssel. */
export function validServerConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return null;
  const url = String(cfg.url || '').trim().replace(/\/+$/, '');
  const key = String(cfg.key || '').trim();
  if (!/^https:\/\/[a-z0-9]{10,40}\.supabase\.co$/.test(url)) return null;
  if (!/^[A-Za-z0-9._-]{20,600}$/.test(key)) return null;
  if (/^sb_secret_/.test(key) || /service_role/.test(decodeJwtRole(key) || '')) return null; // niemals geheime Schlüssel
  return { url, key };
}

function decodeJwtRole(key) {
  const parts = key.split('.');
  if (parts.length !== 3) return null;
  try {
    const json = JSON.parse(globalThis.atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof json.role === 'string' ? json.role : null;
  } catch { return null; }
}

export const basicRowId = (key) => `basic:${key}`;
export function basicKeyOf(rowId) {
  if (typeof rowId !== 'string' || !rowId.startsWith('basic:')) return null;
  const key = rowId.slice(6);
  return BASIC_LANDS.some((b) => b.key === key) ? key : null;
}
export const isRowId = (id) => isUuid(id) || basicKeyOf(id) !== null;

/** Die Karten-Infos eines Eintrags, die mit übertragen werden (damit die andere Seite ihn anzeigen kann). */
export function entryMeta(e) {
  if (!e) return null;
  return {
    identity: safeText(e.identity, 80), name: safeText(e.name, 200), set: isSetCode(e.set) ? e.set : 'unk', cn: safeText(e.cn, 12),
    standard: e.standard === true, stdFinish: FINISHES.includes(e.stdFinish) ? e.stdFinish : 'nonfoil',
    score: clampInt(e.score, 0, 1000), img: safeImageUrl(e.img), imgDe: safeImageUrl(e.imgDe),
  };
}

export const zeroCounts = () => ({ nonfoil: 0, foil: 0, etched: 0 });
export function diffCounts(before, after) {
  const d = zeroCounts();
  for (const f of FINISHES) d[f] = ((after && after[f]) || 0) - ((before && before[f]) || 0);
  return d;
}
export const isZero = (c) => FINISHES.every((f) => !c[f]);

/** Server-Zeile prüfen (alles, was vom Netz kommt, ist unsicher). */
export function validRow(r) {
  if (!r || typeof r !== 'object' || !isRowId(r.id)) return null;
  const counts = {};
  for (const f of FINISHES) counts[f] = clampInt(r[f], 0, MAX_DELTA);
  const meta = r.meta && typeof r.meta === 'object' && !Array.isArray(r.meta) ? r.meta : null;
  return { id: r.id, counts, meta, rev: clampInt(r.rev, 0, Number.MAX_SAFE_INTEGER), op: typeof r.last_op === 'string' ? r.last_op : null };
}

/** Anzeige-Eintrag aus Server-Stand + noch nicht übertragenen eigenen Änderungen. */
export function buildEntry(id, counts, meta, updatedAt = 0) {
  if (!meta) return null;
  return validEntry({ ...meta, id, counts, updatedAt });
}

export function addCounts(a, b) {
  const out = zeroCounts();
  for (const f of FINISHES) out[f] = Math.max(0, Math.min(MAX_DELTA, ((a && a[f]) || 0) + ((b && b[f]) || 0)));
  return out;
}

/**
 * Warteschlange eigener Änderungen. pending = noch nicht gesendet (pro Karte zusammengefasst),
 * inflight = gerade unterwegs (mit Vorgangs-ID; wird bei Fehler mit derselben ID erneut gesendet → zählt nur einmal).
 */
export class Outbox {
  constructor(saved = null) {
    this.pending = new Map();
    this.inflight = null;
    if (saved && typeof saved === 'object') {
      for (const it of Array.isArray(saved.pending) ? saved.pending : []) this._merge(it);
      if (saved.inflight && isUuid(saved.inflight.op) && Array.isArray(saved.inflight.items)) {
        const items = saved.inflight.items.map(cleanItem).filter(Boolean);
        if (items.length) this.inflight = { op: saved.inflight.op, items };
      }
    }
  }

  get size() { return this.pending.size + (this.inflight ? this.inflight.items.length : 0); }

  add(id, delta, meta = null) {
    this._merge({ id, ...delta, meta });
  }

  _merge(raw) {
    const it = cleanItem(raw);
    if (!it) return;
    const cur = this.pending.get(it.id) || { id: it.id, ...zeroCounts(), meta: null };
    for (const f of FINISHES) cur[f] = Math.max(-MAX_DELTA, Math.min(MAX_DELTA, cur[f] + it[f]));
    if (it.meta) cur.meta = it.meta;
    if (isZero(cur)) this.pending.delete(it.id); else this.pending.set(it.id, cur);
  }

  /** Nächsten Block auf die Reise schicken (oder den noch unbestätigten erneut). */
  take(newOp) {
    if (this.inflight) return this.inflight;
    if (!this.pending.size) return null;
    const items = [...this.pending.values()].slice(0, MAX_PUSH_ITEMS);
    for (const it of items) this.pending.delete(it.id);
    this.inflight = { op: newOp(), items };
    return this.inflight;
  }

  confirm(op) { if (this.inflight && this.inflight.op === op) this.inflight = null; }

  /** Noch nicht im Server-Stand enthaltene eigene Änderung für eine Karte. */
  outstanding(id, row = null) {
    const d = zeroCounts();
    const p = this.pending.get(id);
    if (p) for (const f of FINISHES) d[f] += p[f];
    if (this.inflight && !(row && row.op === this.inflight.op)) {
      const it = this.inflight.items.find((x) => x.id === id);
      if (it) for (const f of FINISHES) d[f] += it[f];
    }
    return d;
  }

  metaOf(id) {
    const p = this.pending.get(id);
    if (p && p.meta) return p.meta;
    const it = this.inflight && this.inflight.items.find((x) => x.id === id);
    return it ? it.meta : null;
  }

  ids() {
    const s = new Set(this.pending.keys());
    if (this.inflight) for (const it of this.inflight.items) s.add(it.id);
    return s;
  }

  clear() { this.pending.clear(); this.inflight = null; }

  toJSON() { return { pending: [...this.pending.values()], inflight: this.inflight }; }
}

function cleanItem(raw) {
  if (!raw || typeof raw !== 'object' || !isRowId(raw.id)) return null;
  const it = { id: raw.id, meta: null };
  for (const f of FINISHES) it[f] = clampInt(raw[f] || 0, -MAX_DELTA, MAX_DELTA);
  if (raw.meta && typeof raw.meta === 'object' && isUuid(raw.id)) it.meta = entryMeta(raw.meta);
  return it;
}

/** Komplette eigene Sammlung als Differenzen (beim Erstellen/„dazuzählen“). */
export function collectionAsItems(entries, basics) {
  const items = [];
  for (const e of entries) {
    if (!e || !isUuid(e.id)) continue;
    const d = diffCounts(null, e.counts);
    if (!isZero(d)) items.push({ id: e.id, ...d, meta: entryMeta(e) });
  }
  for (const [key, n] of Object.entries(sanitizeBasicCounts(basics))) if (n > 0) items.push({ id: basicRowId(key), ...zeroCounts(), nonfoil: n, meta: null });
  return items;
}

// Export/Import der Sammlung (Backup) mit Versionsnummer, Prüfsumme, strenger Validierung und Migrationen.
import { EXPORT_SCHEMA_VERSION, LIMITS, DEFAULT_SETTINGS } from '../config.js';
import { safeJsonParse, isUuid, isSetCode, clampInt, safeText, sha256Hex, safeImageUrl } from './security.js';
import { FINISHES } from './variants.js';
import { sanitizeDeck } from './decks.js';
import { sanitizeBasicCounts } from './basics.js';
import { sanitizeExpense } from './expenses.js';

const APP_ID = 'mtg-sammlung';

/**
 * Migrationen: Schlüssel = Ausgangsversion, Funktion hebt das Dokument genau eine Version an.
 * Neue Formatversion: EXPORT_SCHEMA_VERSION erhöhen und hier eine Funktion für die vorherige Version ergänzen.
 */
export const MIGRATIONS = {
  // v0 (Vorabversion): data.cards = { [scryfallId]: anzahl } ohne Identität. Wird zu Einträgen ohne Identität,
  // die beim nächsten Laden des Sets ergänzt werden (identity = 'unbekannt:' + id).
  0: (doc) => {
    const cards = (doc.data && doc.data.cards) || {};
    const entries = Object.entries(cards).map(([id, n]) => ({
      id, identity: 'unbekannt:' + id, name: '', set: 'unk', cn: '', standard: true, stdFinish: 'nonfoil',
      score: 0, img: null, counts: { nonfoil: n, foil: 0, etched: 0 }, updatedAt: 0,
    }));
    return { ...doc, schema: 1, data: { entries, packs: [], settings: {} } };
  },
  // v1 → v2 (App 2.0): Decks kommen hinzu.
  1: (doc) => ({ ...doc, schema: 2, data: { ...(doc.data || {}), decks: [] } }),
  // v2 → v3 (App 3.3): Ausgaben kommen hinzu.
  2: (doc) => ({ ...doc, schema: 3, data: { ...(doc.data || {}), expenses: [] } }),
};

export async function buildExport({ entries, packs, settings, decks = [], basics = {}, expenses = [] }, now = new Date()) {
  const data = { entries, packs, settings, decks, basics, expenses };
  const checksum = await sha256Hex(JSON.stringify(data));
  return { app: APP_ID, schema: EXPORT_SCHEMA_VERSION, exportedAt: now.toISOString(), checksum, data };
}

export function migrate(doc) {
  let current = doc;
  let guard = 0;
  while (current.schema < EXPORT_SCHEMA_VERSION) {
    const step = MIGRATIONS[current.schema];
    if (!step || guard++ > 50) throw new Error(`Keine Migration von Version ${current.schema} vorhanden`);
    current = step(current);
  }
  return current;
}

export function validEntry(e) {
  if (!e || typeof e !== 'object' || !isUuid(e.id)) return null;
  const identity = safeText(e.identity, 80);
  if (!identity) return null;
  const counts = {};
  let total = 0;
  for (const f of FINISHES) {
    counts[f] = clampInt(e.counts && e.counts[f], 0, LIMITS.maxCountPerFinish);
    total += counts[f];
  }
  if (total === 0) return null;
  return {
    id: e.id,
    identity,
    name: safeText(e.name, 200),
    set: isSetCode(e.set) ? e.set : 'unk',
    cn: safeText(e.cn, 12),
    standard: e.standard === true,
    stdFinish: FINISHES.includes(e.stdFinish) ? e.stdFinish : 'nonfoil',
    score: clampInt(e.score, 0, 1000),
    img: safeImageUrl(e.img),
    imgDe: safeImageUrl(e.imgDe),
    counts,
    updatedAt: clampInt(e.updatedAt, 0, 8.64e15),
  };
}

function validPack(p) {
  if (!p || typeof p !== 'object') return null;
  const date = typeof p.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : null;
  if (!date || !isSetCode(p.set)) return null;
  const cards = Array.isArray(p.cards) ? p.cards.filter(isUuid).slice(0, 100) : [];
  return { date, set: p.set, cards, ts: clampInt(p.ts, 0, 8.64e15) };
}

function validSettings(s) {
  const out = {};
  if (!s || typeof s !== 'object') return out;
  if (['standard', 'best'].includes(s.imageMode)) out.imageMode = s.imageMode;
  if (['grey', 'placeholder'].includes(s.missingStyle)) out.missingStyle = s.missingStyle;
  if (Array.isArray(s.hiddenSetTypes)) out.hiddenSetTypes = s.hiddenSetTypes.filter((t) => typeof t === 'string' && /^[a-z_]{2,30}$/.test(t)).slice(0, 40);
  if (s.dailyPackGoal !== undefined) out.dailyPackGoal = clampInt(s.dailyPackGoal, 1, 36);
  if (['de', 'en'].includes(s.cardLanguage)) out.cardLanguage = s.cardLanguage;
  if (['sets', 'cards'].includes(s.startMode)) out.startMode = s.startMode;
  if (typeof s.autoUpdate === 'boolean') out.autoUpdate = s.autoUpdate;
  if (typeof s.showLinked === 'boolean') out.showLinked = s.showLinked;
  if (typeof s.quickAdd === 'boolean') out.quickAdd = s.quickAdd;
  return out;
}

/**
 * Prüft eine Backup-Datei vollständig. Wirft nie; gibt { ok, data?, errors[], skipped }.
 */
export async function parseImport(text) {
  const errors = [];
  if (typeof text !== 'string') return { ok: false, errors: ['Datei konnte nicht gelesen werden'] };
  if (text.length > LIMITS.maxImportBytes) return { ok: false, errors: ['Datei ist zu groß'] };
  let doc;
  try { doc = safeJsonParse(text); } catch { return { ok: false, errors: ['Keine gültige JSON-Datei'] }; }
  if (!doc || typeof doc !== 'object' || doc.app !== APP_ID) return { ok: false, errors: ['Keine Sicherung dieser App'] };
  if (!Number.isInteger(doc.schema) || doc.schema < 0) return { ok: false, errors: ['Unbekannte Formatversion'] };
  if (doc.schema > EXPORT_SCHEMA_VERSION) return { ok: false, errors: ['Sicherung stammt aus einer neueren App-Version – bitte App aktualisieren'] };

  if (doc.schema >= 1 && typeof doc.checksum === 'string') {
    const actual = await sha256Hex(JSON.stringify(doc.data));
    if (actual !== doc.checksum) return { ok: false, errors: ['Prüfsumme stimmt nicht – Datei beschädigt oder verändert'] };
  }

  try { doc = migrate(doc); } catch (err) { return { ok: false, errors: [err.message] }; }

  const d = doc.data || {};
  const rawEntries = Array.isArray(d.entries) ? d.entries : [];
  const entries = [];
  let skipped = 0;
  const seen = new Set();
  for (const raw of rawEntries) {
    const e = validEntry(raw);
    if (!e || seen.has(e.id)) { skipped++; continue; }
    seen.add(e.id);
    entries.push(e);
  }
  const packs = (Array.isArray(d.packs) ? d.packs : []).map(validPack).filter(Boolean);
  const settings = { ...DEFAULT_SETTINGS, ...validSettings(d.settings) };
  const decks = (Array.isArray(d.decks) ? d.decks.slice(0, 500) : []).map(sanitizeDeck).filter(Boolean);
  if (skipped) errors.push(`${skipped} ungültige Einträge übersprungen`);
  const basics = sanitizeBasicCounts(d.basics);
  const expenses = (Array.isArray(d.expenses) ? d.expenses.slice(0, 20000) : []).map(sanitizeExpense).filter(Boolean);
  return { ok: true, data: { entries, packs, settings, decks, basics, expenses }, errors, skipped };
}

// ---------------- Sammlung teilen / verbinden ----------------

const SHARE_KIND = 'share';

/** Teilen-Datei: die eigene Sammlung (ohne Decks/Einstellungen) mit Name und fester Profil-ID. */
export async function buildShare({ profile, entries, basics }, now = new Date()) {
  const data = { profile: { id: profile.id, name: profile.name }, entries, basics };
  return { app: APP_ID, kind: SHARE_KIND, schema: 1, exportedAt: now.toISOString(), checksum: await sha256Hex(JSON.stringify(data)), data };
}

export function cleanProfileName(name) {
  // eslint-disable-next-line no-control-regex
  return safeText(String(name ?? ''), 200).replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30);
}

/** Prüft eine Teilen-Datei vollständig. Wirft nie; gibt { ok, profile?, entries?, basics?, errors[] }. */
export async function parseShare(text) {
  if (typeof text !== 'string') return { ok: false, errors: ['Datei konnte nicht gelesen werden'] };
  if (text.length > LIMITS.maxImportBytes) return { ok: false, errors: ['Datei ist zu groß'] };
  let doc;
  try { doc = safeJsonParse(text); } catch { return { ok: false, errors: ['Keine gültige Datei'] }; }
  if (!doc || doc.app !== APP_ID) return { ok: false, errors: ['Keine Datei dieser App'] };
  if (doc.kind !== SHARE_KIND) return { ok: false, errors: ['Das ist eine Sicherung, keine geteilte Sammlung – bitte unter „Sicherung“ importieren'] };
  if (doc.schema !== 1 || !doc.data) return { ok: false, errors: ['Unbekannte Version – bitte App aktualisieren'] };
  if (typeof doc.checksum !== 'string' || (await sha256Hex(JSON.stringify(doc.data))) !== doc.checksum) return { ok: false, errors: ['Prüfsumme stimmt nicht – Datei beschädigt oder verändert'] };
  const p = doc.data.profile || {};
  if (!isUuid(p.id)) return { ok: false, errors: ['Ungültige Sammlungs-ID'] };
  const entries = [];
  const seen = new Set();
  for (const raw of Array.isArray(doc.data.entries) ? doc.data.entries.slice(0, 200000) : []) {
    const e = validEntry(raw);
    if (e && !seen.has(e.id)) { seen.add(e.id); entries.push(e); }
  }
  return {
    ok: true, errors: [],
    profile: { id: p.id, name: cleanProfileName(p.name) || 'Partner' },
    entries, basics: sanitizeBasicCounts(doc.data.basics),
    exportedAt: typeof doc.exportedAt === 'string' ? doc.exportedAt.slice(0, 40) : '',
  };
}

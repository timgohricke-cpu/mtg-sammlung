// Ausgaben-Tracking: was man für Karten ausgegeben hat (Booster, Displays, Einzelkarten …).
// Beträge werden in Cent als ganze Zahl gespeichert (keine Rundungsfehler).
import { safeText, isSetCode, clampInt } from './security.js';

export const EXPENSE_CATEGORIES = Object.freeze({
  booster: 'Booster',
  display: 'Display / Box',
  single: 'Einzelkarte',
  deck: 'Fertigdeck / Bundle',
  accessory: 'Zubehör (Hüllen, Box …)',
  other: 'Sonstiges',
});

export const MAX_EXPENSE_CENTS = 10_000_000; // 100.000 €
const ID_RE = /^x-[0-9a-z-]{6,40}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** "12,50" | "12.50" | "1.234,56" | 12.5 → 1250 (Cent) oder null bei Unsinn. */
export function parseEuro(input) {
  if (typeof input === 'number') return Number.isFinite(input) && input >= 0 ? Math.round(input * 100) : null;
  let s = String(input ?? '').trim().replace(/\s|€/g, '');
  if (!s) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  return cents <= MAX_EXPENSE_CENTS ? cents : null;
}

export function newExpenseId(random = () => globalThis.crypto.randomUUID()) {
  return 'x-' + random();
}

/** Bereinigt eine Ausgabe (aus Formular, Speicher oder Backup). null bei Unbrauchbarem. */
export function sanitizeExpense(raw) {
  if (!raw || typeof raw !== 'object' || !ID_RE.test(String(raw.id || ''))) return null;
  const cents = clampInt(raw.cents, 0, MAX_EXPENSE_CENTS);
  if (!Number.isInteger(raw.cents) || raw.cents < 0) return null;
  if (!DATE_RE.test(String(raw.date || ''))) return null;
  // eslint-disable-next-line no-control-regex
  const note = safeText(String(raw.note ?? ''), 200).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
  return {
    id: raw.id,
    date: raw.date,
    cents,
    category: Object.hasOwn(EXPENSE_CATEGORIES, raw.category) ? raw.category : 'other',
    qty: clampInt(raw.qty ?? 1, 1, 999),
    set: isSetCode(raw.set) ? raw.set : null,
    note,
    createdAt: clampInt(raw.createdAt, 0, 8.64e15),
  };
}

/** Summen: gesamt, je Kategorie, je Monat (YYYY-MM), je Set, Anzahl Booster. */
export function summarizeExpenses(list) {
  const out = { total: 0, count: 0, byCategory: {}, byMonth: {}, bySet: {}, boosters: 0 };
  for (const e of list) {
    out.total += e.cents;
    out.count++;
    out.byCategory[e.category] = (out.byCategory[e.category] || 0) + e.cents;
    const m = e.date.slice(0, 7);
    out.byMonth[m] = (out.byMonth[m] || 0) + e.cents;
    if (e.set) out.bySet[e.set] = (out.bySet[e.set] || 0) + e.cents;
    if (e.category === 'booster') out.boosters += e.qty;
  }
  return out;
}

export const centsToEuro = (cents) => (Number(cents) || 0) / 100;

// Standardländer: Anzahl wird unabhängig vom Set gezählt (eingeben, erhöhen, verringern).
// Hat man z. B. 20 Wälder, gilt "Forest" in JEDEM Set als gesammelt.
import { clampInt } from './security.js';

export const BASIC_LANDS = Object.freeze([
  { key: 'Plains', de: 'Ebene', color: 'W' },
  { key: 'Island', de: 'Insel', color: 'U' },
  { key: 'Swamp', de: 'Sumpf', color: 'B' },
  { key: 'Mountain', de: 'Gebirge', color: 'R' },
  { key: 'Forest', de: 'Wald', color: 'G' },
  { key: 'Wastes', de: 'Ödnis', color: 'C' },
  { key: 'Snow-Covered Plains', de: 'Verschneite Ebene', color: 'W', snow: true },
  { key: 'Snow-Covered Island', de: 'Verschneite Insel', color: 'U', snow: true },
  { key: 'Snow-Covered Swamp', de: 'Verschneiter Sumpf', color: 'B', snow: true },
  { key: 'Snow-Covered Mountain', de: 'Verschneites Gebirge', color: 'R', snow: true },
  { key: 'Snow-Covered Forest', de: 'Verschneiter Wald', color: 'G', snow: true },
]);

export const MAX_BASICS = 9999;
const KEYS = new Set(BASIC_LANDS.map((b) => b.key));

export const isBasicName = (name) => KEYS.has(String(name || '').split(' // ')[0]);
export const isBasicType = (typeLine) => /\bBasic\b/.test(typeLine || '') && /\bLand\b/.test(typeLine || '');

/** Bereinigt gespeicherte Anzahlen: { Plains: 20, Forest: 12 … } */
export function sanitizeBasicCounts(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const b of BASIC_LANDS) {
    const n = clampInt(raw[b.key], 0, MAX_BASICS);
    if (n > 0) out[b.key] = n;
  }
  return out;
}

/** Bereinigt die Zuordnung Name → Karten-Identität: { Plains: 'id-…' } */
export function sanitizeBasicIds(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const b of BASIC_LANDS) if (typeof raw[b.key] === 'string' && /^id-[0-9a-f]{14}$/.test(raw[b.key])) out[b.key] = raw[b.key];
  return out;
}

/** Feste Pseudo-IDs (UUID-Form) für die Standardland-Einträge der Sammlung. owner 0 = ich, 1+ = verbundene Sammlungen. */
export function basicEntryId(key, owner = 0) {
  const i = BASIC_LANDS.findIndex((b) => b.key === key);
  return `00000000-0000-4000-b${String(owner).padStart(3, '0')}-${String(i + 1).padStart(12, '0')}`;
}

/** Standardländer als Sammlungseinträge (zählen wie eine Karte, unabhängig vom Set). */
export function basicEntries(counts, ids, owner = 0) {
  const out = [];
  for (const b of BASIC_LANDS) {
    const n = counts[b.key] || 0;
    if (n <= 0 || !ids[b.key]) continue;
    out.push({
      id: basicEntryId(b.key, owner), identity: ids[b.key], name: b.key, set: 'basic', cn: '', standard: true, stdFinish: 'nonfoil',
      score: 0, img: null, counts: { nonfoil: n, foil: 0, etched: 0 }, updatedAt: 0, basic: true,
    });
  }
  return out;
}

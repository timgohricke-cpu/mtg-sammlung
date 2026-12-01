// Filtern und Sortieren von Kartengruppen. Neue Filter/Sortierungen werden hier registriert (modular).
import { RARITY_ORDER } from '../config.js';
import { sanitizeSearch } from './security.js';
import { compareCollectorNumbers } from './variants.js';

export const STATUS_FILTERS = Object.freeze({
  all: { label: 'Alle', test: () => true },
  missing: { label: 'Fehlen noch', test: (g, c) => !c.ownsIdentity(g.identity) },
  owned: { label: 'Gesammelt', test: (g, c) => c.ownsIdentity(g.identity) },
  onlyStandard: { label: 'Nur Standard', test: (g, c) => c.ownsOnlyStandard(g.identity) },
  missingOrStandard: { label: 'Fehlen oder nur Standard', test: (g, c) => !c.ownsIdentity(g.identity) || c.ownsOnlyStandard(g.identity) },
  special: { label: 'Mit Variante', test: (g, c) => c.ownsSpecial(g.identity) },
});

export const TYPE_CATEGORIES = Object.freeze([
  { key: 'creature', label: 'Kreatur', match: /\bCreature\b/ },
  { key: 'planeswalker', label: 'Planeswalker', match: /\bPlaneswalker\b/ },
  { key: 'instant', label: 'Spontanzauber', match: /\bInstant\b/ },
  { key: 'sorcery', label: 'Hexerei', match: /\bSorcery\b/ },
  { key: 'enchantment', label: 'Verzauberung', match: /\bEnchantment\b/ },
  { key: 'artifact', label: 'Artefakt', match: /\bArtifact\b/ },
  { key: 'battle', label: 'Kampf', match: /\bBattle\b/ },
  { key: 'land', label: 'Land', match: /\bLand\b/ },
]);

export const COLOR_CATEGORIES = Object.freeze([
  { key: 'W', label: 'Weiß' }, { key: 'U', label: 'Blau' }, { key: 'B', label: 'Schwarz' },
  { key: 'R', label: 'Rot' }, { key: 'G', label: 'Grün' }, { key: 'M', label: 'Mehrfarbig' },
  { key: 'C', label: 'Farblos' }, { key: 'L', label: 'Land' },
]);

/** Farbkategorie einer Gruppe: W/U/B/R/G, M (mehrfarbig), C (farblos), L (Land). */
export function colorCategory(g) {
  const colors = g.colors || [];
  if (colors.length > 1) return 'M';
  if (colors.length === 1) return colors[0];
  return /\bLand\b/.test(g.typeLine || '') ? 'L' : 'C';
}

export function typeCategory(g) {
  const hit = TYPE_CATEGORIES.find((t) => t.match.test(g.typeLine || ''));
  return hit ? hit.key : 'other';
}

const COLOR_RANK = { W: 0, U: 1, B: 2, R: 3, G: 4, M: 5, C: 6, L: 7 };
const TYPE_RANK = Object.fromEntries(TYPE_CATEGORIES.map((t, i) => [t.key, i]));
TYPE_RANK.other = 99;

export const SORTS = Object.freeze({
  number: { label: 'Sammlernummer', cmp: (a, b) => (a.set === b.set ? compareCollectorNumbers(a.cn, b.cn) : (a.released || '').localeCompare(b.released || '')) },
  name: { label: 'Name', cmp: (a, b) => a.name.localeCompare(b.name, 'de') },
  rarity: { label: 'Seltenheit', cmp: (a, b) => (RARITY_ORDER[a.rarity] ?? 9) - (RARITY_ORDER[b.rarity] ?? 9) },
  color: { label: 'Farbe', cmp: (a, b) => COLOR_RANK[colorCategory(a)] - COLOR_RANK[colorCategory(b)] },
  type: { label: 'Kartentyp', cmp: (a, b) => TYPE_RANK[typeCategory(a)] - TYPE_RANK[typeCategory(b)] },
  cmc: { label: 'Manawert', cmp: (a, b) => (a.cmc || 0) - (b.cmc || 0) },
  price: { label: 'Preis', cmp: (a, b) => (a.price ?? -1) - (b.price ?? -1) },
  released: { label: 'Erscheinungsdatum', cmp: (a, b) => (a.released || '').localeCompare(b.released || '') },
  sets: { label: 'Anzahl Sets', cmp: (a, b) => a.sets.length - b.sets.length },
});

export function defaultCriteria() {
  return { status: 'all', colors: [], rarities: [], types: [], text: '', sort: 'number', dir: 'asc' };
}

/** Filtert und sortiert. Gibt eine neue Liste zurück. */
export function applyCriteria(groups, criteria, collection) {
  const c = { ...defaultCriteria(), ...criteria };
  const status = STATUS_FILTERS[c.status] || STATUS_FILTERS.all;
  const text = sanitizeSearch(c.text).toLowerCase();
  const colors = new Set(c.colors);
  const rarities = new Set(c.rarities);
  const types = new Set(c.types);

  const out = groups.filter((g) => {
    if (!status.test(g, collection)) return false;
    if (colors.size && !colors.has(colorCategory(g))) return false;
    if (rarities.size && !rarities.has(g.rarity)) return false;
    if (types.size && !types.has(typeCategory(g))) return false;
    if (text) {
      const hay = (g.name + '\n' + (g.typeLine || '') + '\n' + (g.standard.oracleText || '')).toLowerCase();
      if (!hay.includes(text)) return false;
    }
    return true;
  });

  const sort = SORTS[c.sort] || SORTS.number;
  const dir = c.dir === 'desc' ? -1 : 1;
  out.sort((a, b) => dir * sort.cmp(a, b) || a.name.localeCompare(b.name, 'de') || compareCollectorNumbers(a.cn, b.cn));
  return out;
}

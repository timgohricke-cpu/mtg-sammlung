// Filtern und Sortieren von Kartengruppen – angelehnt an das Filtersystem von MTG Arena.
// Neue Filter/Sortierungen werden hier registriert; Filterleiste und Filterblatt bauen sich daraus auf.
import { RARITY_ORDER } from '../config.js';
import { sanitizeSearch } from './security.js';
import { compareCollectorNumbers, FINISHES, variantTags } from './variants.js';

/**
 * Standardland-Kachel im Set (ein Druck): eigene Exemplare genau dieses Drucks. Normale Drucke gelten zusätzlich
 * als gesammelt, wenn allgemeine Standardländer gezählt sind (die gelten für jedes Set); Spezial-Art nur einzeln.
 */
export function printOwnership(g, c) {
  const p = g.standard;
  const counts = FINISHES.map((f) => c.count(p.id, f));
  const own = counts.reduce((a, b) => a + b, 0);
  const tag = variantTags(p).filter((t) => t !== 'Promo')[0] || null;
  const slot = tag ? null : c.identityIndex().get(g.identity);
  const generic = slot ? slot.entries.filter((e) => e.basic).reduce((s, e) => s + e.counts.nonfoil, 0) : 0;
  return { own, generic, copies: own + generic, owned: own + generic > 0, foilOnly: own > 0 && counts[0] === 0, tag };
}
export const ownsPrint = (g, c) => printOwnership(g, c).owned;
const owns = (g, c) => (g.basicPrint ? ownsPrint(g, c) : c.ownsIdentity(g.identity));

export const STATUS_FILTERS = Object.freeze({
  all: { label: 'Alle', test: () => true },
  missing: { label: 'Fehlen noch', test: (g, c) => !owns(g, c) },
  owned: { label: 'Gesammelt', test: (g, c) => owns(g, c) },
  onlyStandard: { label: 'Nur Standard', test: (g, c) => (g.basicPrint ? ownsPrint(g, c) : c.ownsOnlyStandard(g.identity)) },
  missingOrStandard: { label: 'Fehlen oder nur Standard', test: (g, c) => !owns(g, c) || (!g.basicPrint && c.ownsOnlyStandard(g.identity)) },
  special: { label: 'Mit Variante', test: (g, c) => !g.basicPrint && c.ownsSpecial(g.identity) },
});

/** Kartentypen. supertype: true = Zusatzmerkmal (z. B. Legendär), zählt nicht als Haupttyp beim Sortieren. */
export const TYPE_CATEGORIES = Object.freeze([
  { key: 'creature', label: 'Kreatur', match: /\bCreature\b/ },
  { key: 'planeswalker', label: 'Planeswalker', match: /\bPlaneswalker\b/ },
  { key: 'instant', label: 'Spontanzauber', match: /\bInstant\b/ },
  { key: 'sorcery', label: 'Hexerei', match: /\bSorcery\b/ },
  { key: 'enchantment', label: 'Verzauberung', match: /\bEnchantment\b/ },
  { key: 'artifact', label: 'Artefakt', match: /\bArtifact\b/ },
  { key: 'battle', label: 'Kampf', match: /\bBattle\b/ },
  { key: 'land', label: 'Land', match: /\bLand\b/ },
  { key: 'legendary', label: 'Legendär', match: /\bLegendary\b/, supertype: true },
  { key: 'basic', label: 'Standardland', match: /\bBasic\b/, supertype: true },
]);

/** Farbschalter wie in Arena: fünf Farben, farblos, mehrfarbig. */
export const COLOR_CATEGORIES = Object.freeze([
  { key: 'W', label: 'Weiß' }, { key: 'U', label: 'Blau' }, { key: 'B', label: 'Schwarz' },
  { key: 'R', label: 'Rot' }, { key: 'G', label: 'Grün' }, { key: 'C', label: 'Farblos' }, { key: 'M', label: 'Mehrfarbig' },
]);

export const COLOR_MODES = Object.freeze({
  any: 'Enthält eine der Farben',
  exact: 'Genau diese Farben',
  atMost: 'Höchstens diese Farben',
});

/** Manawert-Schalter 0–6 und 7+. */
export const CMC_BUCKETS = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7]);
export const cmcBucket = (cmc) => Math.min(7, Math.max(0, Math.floor(Number(cmc) || 0)));
export const cmcLabel = (b) => (b === 7 ? '7+' : String(b));

const WUBRG = ['W', 'U', 'B', 'R', 'G'];

/** Farbkategorie einer Gruppe (fürs Sortieren): W/U/B/R/G, M (mehrfarbig), C (farblos), L (Land). */
export function colorCategory(g) {
  const colors = g.colors || [];
  if (colors.length > 1) return 'M';
  if (colors.length === 1) return colors[0];
  return /\bLand\b/.test(g.typeLine || '') ? 'L' : 'C';
}

export const COLOR_STAT_ORDER = Object.freeze(['W', 'U', 'B', 'R', 'G', 'M', 'C', 'L']);
export const COLOR_CATEGORY_LABEL = Object.freeze({ W: 'Weiß', U: 'Blau', B: 'Schwarz', R: 'Rot', G: 'Grün', M: 'Mehrfarbig', C: 'Farblos', L: 'Länder' });

/**
 * Wie viele Karten je Farbe gesammelt sind (jede Karte zählt einmal, Varianten egal).
 * @returns {Array<{key, label, owned, total}>} nur Farben, die im Set vorkommen
 */
export function colorBreakdown(groups, collection) {
  const map = new Map(COLOR_STAT_ORDER.map((k) => [k, { key: k, label: COLOR_CATEGORY_LABEL[k], owned: 0, total: 0 }]));
  for (const g of groups) {
    const slot = map.get(colorCategory(g)) || map.get('C');
    slot.total++;
    if (collection && collection.ownsIdentity(g.identity)) slot.owned++;
  }
  return [...map.values()].filter((v) => v.total > 0);
}

/** Alle Typkategorien einer Karte (eine Artefaktkreatur ist Artefakt UND Kreatur). */
export function typeCategories(g) {
  const tl = g.typeLine || '';
  const keys = TYPE_CATEGORIES.filter((t) => t.match.test(tl)).map((t) => t.key);
  if (!keys.some((k) => !TYPE_CATEGORIES.find((t) => t.key === k).supertype)) keys.push('other');
  return keys;
}

/** Haupttyp (fürs Sortieren). */
export function typeCategory(g) {
  return typeCategories(g).find((k) => k === 'other' || !TYPE_CATEGORIES.find((t) => t.key === k).supertype);
}

/** Prüft die Farbauswahl im gewählten Modus. */
export function matchesColors(g, chosen, mode = 'any') {
  if (!chosen || chosen.length === 0) return true;
  const cs = (g.colors || []).filter((c) => WUBRG.includes(c));
  const want = new Set(chosen.filter((c) => WUBRG.includes(c)));
  const wantC = chosen.includes('C');
  const wantM = chosen.includes('M');
  const multi = cs.length > 1;
  if (mode === 'exact') {
    if (wantM && !multi) return false;
    if (want.size === 0) return wantC ? cs.length === 0 : multi;
    return cs.length === want.size && cs.every((c) => want.has(c));
  }
  if (mode === 'atMost') {
    if (wantM && !multi) return false;
    if (cs.length === 0) return wantC || want.size > 0;
    return want.size > 0 && cs.every((c) => want.has(c));
  }
  return cs.some((c) => want.has(c)) || (wantC && cs.length === 0) || (wantM && multi);
}

const COLOR_RANK = { W: 0, U: 1, B: 2, R: 3, G: 4, M: 5, C: 6, L: 7 };
const TYPE_RANK = Object.fromEntries(TYPE_CATEGORIES.map((t, i) => [t.key, i]));
TYPE_RANK.other = 99;

export const SORTS = Object.freeze({
  number: { label: 'Sammlernummer', cmp: (a, b) => (a.set === b.set ? compareCollectorNumbers(a.cn, b.cn) : (a.released || '').localeCompare(b.released || '')) },
  name: { label: 'Name', cmp: (a, b, lang) => collate(nameOf(a, lang), nameOf(b, lang)) },
  cmc: { label: 'Manawert', cmp: (a, b) => (a.cmc || 0) - (b.cmc || 0) },
  color: { label: 'Farbe', cmp: (a, b) => COLOR_RANK[colorCategory(a)] - COLOR_RANK[colorCategory(b)] },
  type: { label: 'Kartentyp', cmp: (a, b) => TYPE_RANK[typeCategory(a)] - TYPE_RANK[typeCategory(b)] },
  rarity: { label: 'Seltenheit', cmp: (a, b) => (RARITY_ORDER[a.rarity] ?? 9) - (RARITY_ORDER[b.rarity] ?? 9) },
  price: { label: 'Preis', cmp: (a, b) => (a.price ?? -1) - (b.price ?? -1) },
  released: { label: 'Erscheinungsdatum', cmp: (a, b) => (a.released || '').localeCompare(b.released || '') },
  sets: { label: 'Anzahl Sets', cmp: (a, b) => a.sets.length - b.sets.length },
});

// Ein Collator statt localeCompare(…, 'de'): der legt bei jedem Vergleich intern einen neuen an (bei 38.000 Karten sehr langsam).
const collator = new Intl.Collator('de');
const collate = collator.compare;

function nameOf(g, lang) {
  if (!lang) return g.name;
  const p = g.standard || g;
  return (lang === 'de' && p.de && p.de.name) || p.name || g.name || '';
}

export function defaultCriteria() {
  return {
    status: 'all', text: '', sort: 'number', dir: 'asc', lang: 'de',
    colors: [], colorMode: 'any', cmc: [], types: [], rarities: [], keywords: [], sets: [],
  };
}

/** Anzahl aktiver Zusatzfilter (für das Abzeichen am Filter-Knopf). */
export function activeFilterCount(criteria) {
  const c = { ...defaultCriteria(), ...criteria };
  return ['colors', 'cmc', 'types', 'rarities', 'keywords', 'sets'].reduce((n, k) => n + (c[k].length ? 1 : 0), 0)
    + (c.status !== 'all' ? 1 : 0);
}

/** Häufigkeit der Schlüsselwörter in einer Kartenliste (für die Auswahl im Filterblatt). */
export function keywordStats(groups) {
  const counts = new Map();
  for (const g of groups) for (const k of g.keywords || []) counts.set(k, (counts.get(k) || 0) + 1);
  return [...counts.entries()].map(([keyword, count]) => ({ keyword, count }))
    .sort((a, b) => b.count - a.count || a.keyword.localeCompare(b.keyword));
}

/** Filtert und sortiert. Gibt eine neue Liste zurück. */
export function applyCriteria(groups, criteria, collection) {
  const c = { ...defaultCriteria(), ...criteria };
  const status = STATUS_FILTERS[c.status] || STATUS_FILTERS.all;
  const text = sanitizeSearch(c.text).toLowerCase();
  const rarities = new Set(c.rarities);
  const types = new Set(c.types);
  const cmc = new Set(c.cmc);
  const sets = new Set(c.sets);
  const keywords = c.keywords;

  const out = groups.filter((g) => {
    if (!status.test(g, collection)) return false;
    if (!matchesColors(g, c.colors, c.colorMode)) return false;
    if (cmc.size && !cmc.has(cmcBucket(g.cmc))) return false;
    if (rarities.size && !rarities.has(g.rarity)) return false;
    if (types.size && !typeCategories(g).some((t) => types.has(t))) return false;
    if (keywords.length && !keywords.every((k) => (g.keywords || []).includes(k))) return false;
    if (sets.size && !(g.sets || [g.set]).some((s) => sets.has(s))) return false;
    if (text) {
      const s = g.standard || {};
      const de = s.de || {};
      const hay = [g.name, g.typeLine, s.oracleText, de.name, de.typeLine, de.text].filter(Boolean).join('\n').toLowerCase();
      if (!hay.includes(text)) return false;
    }
    return true;
  });

  const sort = SORTS[c.sort] || SORTS.number;
  const dir = c.dir === 'desc' ? -1 : 1;
  out.sort((a, b) => dir * sort.cmp(a, b, c.lang) || collate(nameOf(a, c.lang), nameOf(b, c.lang)) || compareCollectorNumbers(a.cn, b.cn));
  return out;
}

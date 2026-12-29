// Gruppiert Drucke zu "Karten" (eine Gruppe = eine Identität). Varianten hängen an der Gruppe.
import { pickStandard, priceFor, standardFinish, compareCollectorNumbers } from './variants.js';
import { isBasicType } from './basics.js';

/**
 * @param {Array} prints  schlanke Drucke
 * @param {'set'|'global'} mode  'set' = alle Drucke stammen aus einem Set; 'global' = über alle Sets
 */
export function buildGroups(prints, mode = 'set') {
  const map = new Map();
  for (const p of prints) {
    let g = map.get(p.identity);
    if (!g) { g = { identity: p.identity, prints: [] }; map.set(p.identity, g); }
    g.prints.push(p);
  }
  const groups = [];
  for (const g of map.values()) {
    const standard = mode === 'set'
      ? (g.prints.find((p) => p.isStandard) || pickStandard(g.prints))
      : globalStandard(g.prints);
    const sets = [...new Set(g.prints.map((p) => p.set))];
    const released = g.prints.reduce((min, p) => (p.released && (!min || p.released < min) ? p.released : min), '');
    const price = priceFor(standard, standardFinish(standard));
    groups.push({
      identity: g.identity,
      name: standard.name,
      prints: g.prints,
      standard,
      sets,
      rarity: standard.rarity,
      colors: standard.colors,
      typeLine: standard.typeLine,
      cmc: standard.cmc,
      keywords: standard.keywords || [],
      cn: standard.cn,
      set: standard.set,
      released,
      price: price ? price.value : null,
    });
  }
  return groups;
}

/**
 * Standardländer im Set: jeder Druck (auch Full Art, Showcase …) wird eine eigene Kachel,
 * damit man sie wie normale Karten eintragen kann. Für den Fortschritt zählt weiter die Gruppe.
 */
export function splitBasicPrints(groups) {
  const out = [];
  for (const g of groups) {
    if (g.basicPrint || !isBasicType(g.typeLine)) { out.push(g); continue; }
    for (const p of [...g.prints].sort((a, b) => compareCollectorNumbers(a.cn, b.cn))) {
      const price = priceFor(p, standardFinish(p));
      out.push({ ...g, key: p.id, prints: [p], standard: p, cn: p.cn, set: p.set, rarity: p.rarity, price: price ? price.value : null, basicPrint: true });
    }
  }
  return out;
}

/** Schlanker Druck für Übersichten (Kachel + Filter), spart Speicher in der globalen Ansicht. */
function miniPrint(p) {
  return {
    id: p.id, oracleId: p.oracleId, identity: p.identity, name: p.name, set: p.set, setName: p.setName, cn: p.cn,
    rarity: p.rarity, released: p.released, colors: p.colors, typeLine: p.typeLine, cmc: p.cmc,
    oracleText: p.oracleText, manaCost: p.manaCost, finishes: p.finishes, img: p.img, prices: p.prices, isStandard: !!p.isStandard,
    artist: p.artist, scryfallUri: p.scryfallUri, keywords: p.keywords || [], de: p.de || null,
    colorIdentity: p.colorIdentity || [], power: p.power || '', toughness: p.toughness || '',
    producedMana: p.producedMana || [], legalities: p.legalities || {}, layout: p.layout || '',
  };
}

/** Zusammenfassung einer Gruppe für die globale Ansicht (wird in IndexedDB gespeichert). */
export function summarize(group) {
  return {
    identity: group.identity, name: group.name, standard: miniPrint(group.standard), sets: [...group.sets],
    rarity: group.rarity, colors: group.colors, typeLine: group.typeLine, cmc: group.cmc, keywords: group.keywords, cn: group.cn,
    set: group.set, released: group.released, price: group.price, prints: [],
  };
}

/** Führt eine bestehende Zusammenfassung mit einer neuen (aus einem weiteren Set) zusammen. */
export function mergeSummary(existing, incoming) {
  if (!existing) return incoming;
  const sets = [...new Set([...existing.sets, ...incoming.sets])];
  const released = [existing.released, incoming.released].filter(Boolean).sort()[0] || '';
  // Bevorzugt einen Standarddruck mit deutscher Version; sonst ersetzt das gleiche oder neuere Set die Basis
  // (so kommen nach einem Neuladen auch neue Felder an).
  const deIn = !!incoming.standard.de;
  const deEx = !!existing.standard.de;
  const newer = (incoming.standard.released || '') >= (existing.standard.released || '');
  const base = deIn !== deEx ? (deIn ? incoming : existing) : (newer ? incoming : existing);
  return { ...base, sets, released };
}

/** Für die globale Ansicht: Standarddruck aus dem neuesten Set, in dem die Karte einen Standarddruck hat. */
function globalStandard(prints) {
  const standards = prints.filter((p) => p.isStandard);
  const pool = standards.length ? standards : prints;
  return [...pool].sort((a, b) => Number(!!b.de) - Number(!!a.de) || (b.released || '').localeCompare(a.released || '') || compareCollectorNumbers(a.cn, b.cn))[0] || pickStandard(prints);
}

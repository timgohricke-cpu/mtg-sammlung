// Sammlungsmodell. Besitz wird pro Druck (Scryfall-ID) und Finish gezählt.
// "Gesammelt" gilt pro Karten-Identität (identischer Regeltext): Besitzt man die Karte in irgendeinem Set,
// ist sie in JEDEM Set mit identischem Text abgehakt. Varianten zählen nicht zusätzlich zur Vervollständigung.
import { LIMITS } from '../config.js';
import { clampInt, isUuid, safeImageUrl } from './security.js';
import { FINISHES, printScore, finishScore, standardFinish } from './variants.js';

export function emptyCounts() {
  return { nonfoil: 0, foil: 0, etched: 0 };
}

/** Erstellt einen Sammlungseintrag aus einem schlanken Druck. */
export function entryFromPrint(print) {
  return {
    id: print.id,
    identity: print.identity,
    name: print.name,
    set: print.set,
    cn: print.cn,
    standard: !!print.isStandard,
    stdFinish: standardFinish(print),
    score: printScore(print),
    img: print.img ? safeImageUrl(print.img.s) : null,
    imgDe: print.de && print.de.img ? safeImageUrl(print.de.img.s) : null,
    counts: emptyCounts(),
    updatedAt: 0,
  };
}

export class Collection {
  constructor(entries = []) {
    this.entries = new Map();
    this._index = null;
    for (const e of entries) if (e && isUuid(e.id)) this.entries.set(e.id, e);
  }

  get size() { return this.entries.size; }
  get(id) { return this.entries.get(id) || null; }
  toArray() { return [...this.entries.values()]; }

  count(id, finish) {
    const e = this.entries.get(id);
    return e ? e.counts[finish] || 0 : 0;
  }

  /** Setzt die Anzahl. Gibt den Eintrag zurück oder null, wenn er dadurch leer und entfernt wurde. */
  setCount(print, finish, n, now = Date.now()) {
    if (!FINISHES.includes(finish)) throw new RangeError('Unbekanntes Finish: ' + finish);
    if (!print || !isUuid(print.id)) throw new TypeError('Ungültiger Druck');
    const value = clampInt(n, 0, LIMITS.maxCountPerFinish);
    let e = this.entries.get(print.id);
    if (!e) {
      if (value === 0) return null;
      e = entryFromPrint(print);
      this.entries.set(e.id, e);
    } else if (print.isStandard !== undefined) {
      // Standard-Status nachziehen, falls inzwischen bekannt.
      e.standard = !!print.isStandard;
    }
    e.counts = { ...e.counts, [finish]: value };
    e.updatedAt = now;
    this._index = null;
    if (totalOf(e) === 0) {
      this.entries.delete(e.id);
      return null;
    }
    return e;
  }

  add(print, finish, delta = 1, now) {
    return this.setCount(print, finish, this.count(print.id, finish) + delta, now);
  }

  /** Index: Identität -> { total, entries } (wird zwischengespeichert, bis sich etwas ändert). */
  identityIndex() {
    if (this._index) return this._index;
    const idx = new Map();
    for (const e of this.entries.values()) {
      const t = totalOf(e);
      if (t <= 0) continue;
      let slot = idx.get(e.identity);
      if (!slot) { slot = { total: 0, entries: [] }; idx.set(e.identity, slot); }
      slot.total += t;
      slot.entries.push(e);
    }
    this._index = idx;
    return idx;
  }

  ownsIdentity(identity) {
    return this.identityIndex().has(identity);
  }

  /** Besitzt die Karte, aber ausschließlich als Standarddruck im Standard-Finish. */
  ownsOnlyStandard(identity) {
    const slot = this.identityIndex().get(identity);
    if (!slot) return false;
    return slot.entries.every((e) => isPlainStandard(e));
  }

  /** Besitzt mindestens eine besondere Variante (Foil, Showcase, Full Art …). */
  ownsSpecial(identity) {
    const slot = this.identityIndex().get(identity);
    return !!slot && slot.entries.some((e) => !isPlainStandard(e));
  }

  /** Seltenste eigene Variante einer Identität, optional nur innerhalb eines Sets. */
  bestOwned(identity, setCode = null) {
    const slot = this.identityIndex().get(identity);
    if (!slot) return null;
    let best = null;
    for (const e of slot.entries) {
      if (setCode && e.set !== setCode) continue;
      for (const f of FINISHES) {
        if ((e.counts[f] || 0) <= 0) continue;
        const score = e.score + finishScore(f);
        if (!best || score > best.score) best = { entry: e, finish: f, score };
      }
    }
    return best;
  }

  totalCopies() {
    let t = 0;
    for (const e of this.entries.values()) t += totalOf(e);
    return t;
  }

  uniqueIdentities() {
    return this.identityIndex().size;
  }
}

export function totalOf(entry) {
  return FINISHES.reduce((sum, f) => sum + (entry.counts[f] || 0), 0);
}

function isPlainStandard(e) {
  if (!e.standard) return false;
  return FINISHES.every((f) => f === e.stdFinish || (e.counts[f] || 0) === 0);
}

/** Vervollständigung eines Sets: zählt jede Identität nur einmal. */
export function completion(groups, collection) {
  let owned = 0;
  for (const g of groups) if (collection.ownsIdentity(g.identity)) owned++;
  const total = groups.length;
  return { owned, total, percent: total ? Math.round((owned / total) * 1000) / 10 : 0 };
}

/** Führt mehrere Eintragslisten zu einer Sammlung zusammen (gleicher Druck → Anzahlen addiert). Nur lesen! */
export function mergeCollections(...lists) {
  const map = new Map();
  for (const list of lists) {
    for (const e of list || []) {
      if (!e || !isUuid(e.id)) continue;
      const cur = map.get(e.id);
      if (!cur) { map.set(e.id, { ...e, counts: { ...emptyCounts(), ...e.counts } }); continue; }
      for (const f of FINISHES) cur.counts[f] = (cur.counts[f] || 0) + (e.counts[f] || 0);
    }
  }
  return new Collection([...map.values()]);
}

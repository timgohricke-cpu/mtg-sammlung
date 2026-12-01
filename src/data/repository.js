// Repository = Dienstschicht der App. Verbindet Speicher, Scryfall-Client und Sammlung.
// Die Oberfläche spricht ausschließlich mit dieser Klasse.
import { DEFAULT_SETTINGS, CARD_DATA_VERSION } from '../config.js';
import { Collection } from '../core/collection.js';
import { buildGroups, summarize, mergeSummary } from '../core/groups.js';
import { buildExport, parseImport } from '../core/schema.js';
import { isSetCode, isUuid } from '../core/security.js';
import { printScore, standardFinish } from '../core/variants.js';
import { createBus } from '../core/events.js';

const SETS_MAX_AGE_MS = 3 * 24 * 3600 * 1000;
const PRINT_CACHE_SIZE = 6;

export function localDate(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export class Repository {
  constructor({ storage, api, bus = createBus(), now = () => Date.now() }) {
    this.storage = storage;
    this.api = api;
    this.bus = bus;
    this.now = now;
    this.settings = { ...DEFAULT_SETTINGS };
    this.collection = new Collection();
    this.sets = [];
    this.setStatus = new Map();
    this.printCache = new Map(); // LRU: code -> prints
    this.summaries = null;
  }

  async init() {
    const s = await this.storage.get('meta', 'settings');
    if (s && s.value) this.settings = { ...DEFAULT_SETTINGS, ...s.value };
    this.collection = new Collection(await this.storage.getAll('collection'));
    this.sets = await this.storage.getAll('sets');
    for (const st of await this.storage.getAll('setStatus')) this.setStatus.set(st.code, st);
    return this;
  }

  // ---------- Einstellungen ----------
  async updateSettings(patch) {
    this.settings = { ...this.settings, ...patch };
    await this.storage.put('meta', { key: 'settings', value: this.settings });
    this.bus.emit('settings', this.settings);
  }

  // ---------- Sets ----------
  async refreshSets({ force = false, signal } = {}) {
    const meta = await this.storage.get('meta', 'setsFetchedAt');
    const fresh = meta && this.now() - meta.value < SETS_MAX_AGE_MS;
    if (!force && fresh && this.sets.length) return this.sets;
    const sets = await this.api.fetchSets(signal);
    await this.storage.clear('sets');
    await this.storage.putMany('sets', sets);
    await this.storage.put('meta', { key: 'setsFetchedAt', value: this.now() });
    this.sets = sets;
    this.bus.emit('sets', sets);
    return sets;
  }

  visibleSets() {
    const hidden = new Set(this.settings.hiddenSetTypes || []);
    return this.sets
      .filter((s) => !hidden.has(s.type))
      .sort((a, b) => (b.released || '').localeCompare(a.released || '') || a.name.localeCompare(b.name));
  }

  getSet(code) { return this.sets.find((s) => s.code === code) || null; }
  /** Geladen und auf aktuellem Datenstand (ältere Caches werden beim Öffnen automatisch neu geladen). */
  isSetLoaded(code) { const st = this.setStatus.get(code); return !!st && st.v === CARD_DATA_VERSION; }

  completionOf(code) {
    const st = this.setStatus.get(code);
    if (!st) return null;
    let owned = 0;
    for (const id of st.identities) if (this.collection.ownsIdentity(id)) owned++;
    const total = st.identities.length;
    return { owned, total, percent: total ? Math.round((owned / total) * 1000) / 10 : 0 };
  }

  /** Lädt alle Drucke eines Sets (aus dem Cache oder von Scryfall). */
  async getSetPrints(code, { force = false, signal, onProgress } = {}) {
    if (!isSetCode(code)) throw new Error('Ungültiger Set-Code');
    if (!force && this.printCache.has(code)) {
      const v = this.printCache.get(code);
      this.printCache.delete(code); this.printCache.set(code, v);
      return v;
    }
    let prints;
    if (!force && this.isSetLoaded(code)) {
      prints = await this.storage.getAllByIndex('cards', 'set', code);
    } else {
      prints = await this.api.fetchSetCards(code, { signal, onProgress });
      await this._storeSet(code, prints);
    }
    this._remember(code, prints);
    return prints;
  }

  _remember(code, prints) {
    this.printCache.set(code, prints);
    while (this.printCache.size > PRINT_CACHE_SIZE) this.printCache.delete(this.printCache.keys().next().value);
  }

  async _storeSet(code, prints) {
    await this.storage.deleteByIndex('cards', 'set', code);
    await this.storage.putMany('cards', prints);
    const groups = buildGroups(prints, 'set');
    const updates = [];
    for (const g of groups) {
      const existing = await this.storage.get('identities', g.identity);
      updates.push(mergeSummary(existing, summarize(g)));
    }
    await this.storage.putMany('identities', updates);
    const status = { code, v: CARD_DATA_VERSION, loadedAt: this.now(), identities: groups.map((g) => g.identity), prints: prints.length };
    await this.storage.put('setStatus', status);
    this.setStatus.set(code, status);
    this.summaries = null;
    await this._reconcile(prints);
    this.bus.emit('set-loaded', code);
  }

  /** Ergänzt Sammlungseinträge mit aktuellen Daten (z. B. nach Import alter Sicherungen). */
  async _reconcile(prints) {
    const changed = [];
    for (const p of prints) {
      const e = this.collection.get(p.id);
      if (!e) continue;
      const next = {
        ...e, identity: p.identity, name: p.name, set: p.set, cn: p.cn,
        standard: !!p.isStandard, stdFinish: standardFinish(p), score: printScore(p), img: p.img ? p.img.s : e.img,
        imgDe: p.de && p.de.img ? p.de.img.s : (e.imgDe || null),
      };
      if (JSON.stringify(next) !== JSON.stringify(e)) { this.collection.entries.set(p.id, next); changed.push(next); }
    }
    if (changed.length) {
      this.collection._index = null;
      await this.storage.putMany('collection', changed);
      this.bus.emit('collection', null);
    }
  }

  /** Lädt alle sichtbaren, noch nicht geladenen Sets nacheinander herunter. */
  async downloadAllSets({ signal, onProgress, includeLoaded = false } = {}) {
    const todo = this.visibleSets().filter((s) => includeLoaded || !this.isSetLoaded(s.code));
    let done = 0;
    const failed = [];
    for (const s of todo) {
      if (signal && signal.aborted) break;
      try {
        await this.getSetPrints(s.code, { force: true, signal });
      } catch (err) {
        if (signal && signal.aborted) break;
        failed.push(s.code);
      }
      done++;
      if (onProgress) onProgress({ done, total: todo.length, current: s });
    }
    return { done, total: todo.length, failed };
  }

  // ---------- Globale Ansicht ----------
  async getAllSummaries() {
    if (!this.summaries) this.summaries = await this.storage.getAll('identities');
    return this.summaries;
  }

  /** Alle bekannten Drucke einer Karten-Identität (aus allen geladenen Sets). */
  async printsForIdentity(identity) {
    return this.storage.getAllByIndex('cards', 'identity', identity);
  }

  /** Holt alle Drucke einer Karte über alle Sets von Scryfall und speichert sie. */
  async loadAllPrintsOf(oracleId, { signal } = {}) {
    if (!isUuid(oracleId)) return [];
    const prints = await this.api.fetchPrintsByOracle(oracleId, { signal });
    // Bereits vollständig geladene Sets behalten ihre Daten; neue Drucke werden ergänzt.
    const known = new Set((await Promise.all(prints.map((p) => this.storage.get('cards', p.id)))).filter(Boolean).map((p) => p.id));
    const fresh = prints.filter((p) => !known.has(p.id));
    if (fresh.length) await this.storage.putMany('cards', fresh);
    await this._reconcile(prints);
    return prints;
  }

  // ---------- Sammlung ----------
  async setCount(print, finish, n) {
    const entry = this.collection.setCount(print, finish, n, this.now());
    if (entry) await this.storage.put('collection', entry);
    else await this.storage.delete('collection', print.id);
    this.bus.emit('collection', print.identity);
    return entry;
  }

  async addCopy(print, finish, delta = 1) {
    return this.setCount(print, finish, this.collection.count(print.id, finish) + delta);
  }

  // ---------- Booster ----------
  async addPack({ set, cards }) {
    if (!isSetCode(set)) throw new Error('Ungültiger Set-Code');
    const pack = { date: localDate(new Date(this.now())), set, cards: cards.filter(isUuid).slice(0, 100), ts: this.now() };
    await this.storage.put('packs', pack);
    this.bus.emit('packs', pack);
    return pack;
  }

  async packsOn(date = localDate(new Date(this.now()))) {
    return (await this.storage.getAll('packs')).filter((p) => p.date === date);
  }

  // ---------- Backup ----------
  async exportJson() {
    const packs = (await this.storage.getAll('packs')).map(({ pid, ...rest }) => rest);
    const doc = await buildExport({ entries: this.collection.toArray(), packs, settings: this.settings }, new Date(this.now()));
    return JSON.stringify(doc, null, 1);
  }

  /** @param {'merge'|'replace'} mode */
  async importJson(text, mode = 'merge') {
    const result = await parseImport(text);
    if (!result.ok) return result;
    const { entries, packs, settings } = result.data;
    if (mode === 'replace') {
      await this.storage.clear('collection');
      await this.storage.clear('packs');
      this.collection = new Collection();
    }
    const merged = [];
    for (const e of entries) {
      const cur = this.collection.get(e.id);
      const next = cur ? { ...cur, counts: {
        nonfoil: Math.max(cur.counts.nonfoil, e.counts.nonfoil),
        foil: Math.max(cur.counts.foil, e.counts.foil),
        etched: Math.max(cur.counts.etched, e.counts.etched),
      } } : e;
      this.collection.entries.set(e.id, next);
      merged.push(next);
    }
    this.collection._index = null;
    await this.storage.putMany('collection', merged);
    await this.storage.putMany('packs', packs);
    if (mode === 'replace') await this.updateSettings(settings);
    this.bus.emit('collection', null);
    return result;
  }

  // ---------- Aufräumen ----------
  async clearCache() {
    for (const s of ['cards', 'setStatus', 'identities', 'sets']) await this.storage.clear(s);
    await this.storage.delete('meta', 'setsFetchedAt');
    this.setStatus.clear();
    this.printCache.clear();
    this.summaries = null;
    this.sets = [];
    this.bus.emit('sets', []);
  }

  async wipeAll() {
    await this.clearCache();
    await this.storage.clear('collection');
    await this.storage.clear('packs');
    await this.storage.clear('meta');
    this.collection = new Collection();
    this.settings = { ...DEFAULT_SETTINGS };
    this.bus.emit('collection', null);
    this.bus.emit('settings', this.settings);
  }
}

// Repository = Dienstschicht der App. Verbindet Speicher, Datenpaket, Scryfall-Client und Sammlung.
// Die Oberfläche spricht ausschließlich mit dieser Klasse.
// Gespeichert wird kompakt (core/codec.js): Karteninfos einmal pro Karte im Store "oracle", Drucke schlank im Store "cards".
import { DEFAULT_SETTINGS, CARD_DATA_VERSION } from '../config.js';
import { Collection, mergeCollections, totalOf } from '../core/collection.js';
import { BASIC_LANDS, sanitizeBasicCounts, sanitizeBasicIds, basicEntries, isBasicType } from '../core/basics.js';
import { buildGroups, summarize } from '../core/groups.js';
import { buildExport, parseImport, buildShare, parseShare, cleanProfileName } from '../core/schema.js';
import { isSetCode, isUuid } from '../core/security.js';
import { printScore, standardFinish } from '../core/variants.js';
import { createBus } from '../core/events.js';
import { sanitizeDeck } from '../core/decks.js';
import { sanitizeExpense, summarizeExpenses } from '../core/expenses.js';
import { FORMATS, DIGITAL_FORMATS } from '../core/formats.js';
import { encodeOracle, decodeOracle, encodePrint, decodePrint, oracleToSummary, LEG_ORDER } from '../core/codec.js';
import { validSet } from '../core/model.js';
import { diffCounts, isZero, entryMeta, basicRowId } from '../core/sync.js';
import { colorBreakdown } from '../core/filters.js';

const SETS_MAX_AGE_MS = 3 * 24 * 3600 * 1000;
export const WEEK_MS = 7 * 24 * 3600 * 1000;
/** Höchstens so viele veraltete Sets werden pro Wochen-Update (ohne Paket) neu geladen (Rest beim nächsten Start). */
const STALE_SETS_PER_RUN = 40;
const PRINT_CACHE_SIZE = 6;
const PACKAGE_PARALLEL = 4;

export function localDate(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Wählt für die Übersicht den besseren Standarddruck: mit deutscher Version, sonst den neueren. */
function preferSp(a, b) {
  if (!a) return b;
  if (!b) return a;
  const deA = !!a.di; const deB = !!b.di;
  if (deA !== deB) return deA ? a : b;
  return (b.rel || '') >= (a.rel || '') ? b : a;
}

export class Repository {
  constructor({ storage, api, pkg = null, bus = createBus(), now = () => Date.now() }) {
    this.storage = storage;
    this.api = api;
    this.pkg = pkg;
    this.bus = bus;
    this.now = now;
    this.settings = { ...DEFAULT_SETTINGS };
    this.collection = new Collection();
    this.sets = [];
    this.setStatus = new Map();
    this.printCache = new Map(); // LRU: code -> prints
    this.oracleCache = new Map(); // identity -> dekodierter Oracle-Datensatz
    this.summaries = null;
    this.chunk = 3000;     // Karten je Häppchen beim Entpacken (danach kurz Pause für die Oberfläche)
    this._overall = null;  // Gesamtfortschritt (aus den Set-Status, ohne Kartendaten zu lesen)
    this._prices = new Map(); // Druck-ID -> Preise [eur, eurFoil, eurEtched, …] für den Sammlungswert
    this.manifestCache = null;
    this.basics = {};      // { Plains: 20 } – Standardländer, unabhängig vom Set
    this.basicIds = {};    // { Plains: 'id-…' } – Karten-Identität der Standardländer
    this.profile = null;   // { id, name } – diese Sammlung beim Teilen
    this.linked = [];      // verbundene Sammlungen [{ id, name, entries, basics, importedAt, exportedAt }]
    this.sync = null;      // gemeinsame Live-Sammlung (data/sync.js), falls verbunden
    this._view = null; this._ownView = null; this._value = null;
    this.bus.on('collection', () => { this._view = null; this._ownView = null; this._value = null; this._overall = null; });
    this.bus.on('settings', () => { this._view = null; this._value = null; this._overall = null; });
  }

  /**
   * Sammlung zum ANZEIGEN: eigene Karten + Standardländer + (falls eingeschaltet) verbundene Sammlungen.
   * Bearbeitet wird immer nur die eigene Sammlung (this.collection).
   */
  view() {
    if (!this._view) {
      const lists = [this.collection.toArray(), basicEntries(this.basics, this.basicIds, 0)];
      if (this.settings.showLinked !== false) {
        this.linked.forEach((p, i) => { lists.push(p.entries, basicEntries(p.basics, this.basicIds, i + 1)); });
      }
      this._view = mergeCollections(...lists);
    }
    return this._view;
  }

  /** Eigene Sammlung inkl. Standardländer (ohne verbundene) – z. B. für "nur meine" Anzeigen. */
  ownView() {
    if (!this._ownView) this._ownView = mergeCollections(this.collection.toArray(), basicEntries(this.basics, this.basicIds, 0));
    return this._ownView;
  }

  async init() {
    const s = await this.storage.get('meta', 'settings');
    if (s && s.value) this.settings = { ...DEFAULT_SETTINGS, ...s.value };
    this.collection = new Collection(await this.storage.getAll('collection'));
    this.sets = await this.storage.getAll('sets');
    for (const st of await this.storage.getAll('setStatus')) this.setStatus.set(st.code, st);
    const meta = async (k) => { const m = await this.storage.get('meta', k); return m ? m.value : null; };
    this.basics = sanitizeBasicCounts(await meta('basics'));
    this.basicIds = sanitizeBasicIds(await meta('basicIds'));
    this.profile = await meta('profile');
    this.linked = (await meta('linked')) || [];
    this._view = null; this._ownView = null; this._value = null;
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
    await this._saveSets(sets);
    return sets;
  }

  async _saveSets(sets) {
    await this.storage.clear('sets');
    await this.storage.putMany('sets', sets);
    await this.storage.put('meta', { key: 'setsFetchedAt', value: this.now() });
    this.sets = sets;
    this.bus.emit('sets', sets);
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

  /**
   * Fortschritt für die Set-Liste – auch für noch nicht geladene Sets (dann geschätzt aus den eigenen
   * Karten dieses Sets und der Set-Größe laut Scryfall).
   */
  progressOf(code, bySet = null) {
    const exact = this.completionOf(code);
    if (exact) return { ...exact, estimated: false };
    const set = this.getSet(code);
    const ids = bySet ? (bySet.get(code) || new Set()) : new Set(this.view().toArray().filter((e) => e.set === code).map((e) => e.identity));
    const total = set ? (set.printedSize || set.count) : 0;
    const owned = Math.min(ids.size, total || ids.size);
    return { owned, total, percent: total ? Math.round((owned / total) * 1000) / 10 : 0, estimated: true };
  }

  /** Sets sortiert: die mit den meisten gesammelten Karten oben, danach die neuesten. */
  setsByProgress() {
    const bySet = new Map();
    for (const e of this.view().toArray()) {
      if (!bySet.has(e.set)) bySet.set(e.set, new Set());
      bySet.get(e.set).add(e.identity);
    }
    return this.visibleSets()
      .map((s) => ({ set: s, progress: this.progressOf(s.code, bySet) }))
      .sort((a, b) => b.progress.owned - a.progress.owned || b.progress.percent - a.progress.percent
        || (b.set.released || '').localeCompare(a.set.released || ''));
  }

  /** Statistik eines geladenen Sets: je Seltenheit gesammelt/gesamt (jede Karte einmal), Exemplare, fehlende Karten. */
  async setStats(code) {
    const prints = await this.getSetPrints(code);
    const groups = buildGroups(prints, 'set');
    const byRarity = {};
    let copies = 0;
    const missing = [];
    const owned = [];
    for (const g of groups) {
      const r = g.rarity || 'common';
      byRarity[r] = byRarity[r] || { owned: 0, total: 0 };
      byRarity[r].total++;
      const slot = this.view().identityIndex().get(g.identity);
      if (slot) {
        byRarity[r].owned++;
        const here = slot.entries.filter((e) => e.set === code).reduce((sum, e) => sum + e.counts.nonfoil + e.counts.foil + e.counts.etched, 0);
        copies += here;
        owned.push({ group: g, copies: slot.total, copiesHere: here });
      } else {
        missing.push(g);
      }
    }
    return { groups, byRarity, byColor: colorBreakdown(groups, this.view()), copies, missing, owned, total: groups.length, ownedCount: owned.length };
  }

  completionOf(code) {
    const st = this.setStatus.get(code);
    if (!st) return null;
    let owned = 0;
    const view = this.view();
    for (const id of st.identities) if (view.ownsIdentity(id)) owned++;
    const total = st.identities.length;
    return { owned, total, percent: total ? Math.round((owned / total) * 1000) / 10 : 0 };
  }

  // ---------- Kompakter Speicher ----------
  async _oracles(identities) {
    const missing = [...new Set(identities)].filter((id) => !this.oracleCache.has(id));
    if (missing.length) {
      const recs = await this.storage.getMany('oracle', missing);
      recs.forEach((r, i) => { const o = r ? decodeOracle(r) : null; if (o) this.oracleCache.set(missing[i], o); });
    }
    return this.oracleCache;
  }

  async _decodeRecords(records) {
    const oracles = await this._oracles(records.map((r) => r.identity));
    const setsByCode = new Map(this.sets.map((s) => [s.code, s]));
    const out = [];
    for (const r of records) {
      const p = decodePrint(r, oracles.get(r.identity), setsByCode.get(r.set));
      if (p) out.push(p);
    }
    return out;
  }

  /** Lädt alle Drucke eines Sets (Speicher → Datenpaket → Scryfall). */
  async getSetPrints(code, { force = false, signal, onProgress } = {}) {
    if (!isSetCode(code)) throw new Error('Ungültiger Set-Code');
    if (!force && this.printCache.has(code)) {
      const v = this.printCache.get(code);
      this.printCache.delete(code); this.printCache.set(code, v);
      return v;
    }
    let prints;
    if (!force && this.isSetLoaded(code)) {
      prints = await this._decodeRecords(await this.storage.getAllByIndex('cards', 'set', code));
    } else {
      const entry = await this._packageEntry(code, signal);
      if (entry) {
        if (onProgress) onProgress({ loaded: 0, total: entry.prints || 0, phase: 'pkg' });
        prints = await this._installPackageSet(entry, signal);
      } else {
        prints = await this.api.fetchSetCards(code, { signal, onProgress });
        await this._storeSet(code, prints);
        prints = await this._decodeRecords(await this.storage.getAllByIndex('cards', 'set', code));
      }
    }
    this._remember(code, prints);
    return prints;
  }

  _remember(code, prints) {
    this.printCache.set(code, prints);
    while (this.printCache.size > PRINT_CACHE_SIZE) this.printCache.delete(this.printCache.keys().next().value);
  }

  /** Speichert von Scryfall geladene Drucke kompakt und führt die Oracle-Datensätze zusammen. */
  async _storeSet(code, prints) {
    await this.storage.deleteByIndex('cards', 'set', code);
    await this.storage.putMany('cards', prints.map(encodePrint));
    const groups = buildGroups(prints, 'set');
    const existing = await this.storage.getMany('oracle', groups.map((g) => g.identity));
    const updates = groups.map((g, i) => {
      const old = existing[i];
      const sp = preferSp(old && old.sp, encodePrint(g.standard));
      const rel = [old && old.rel, g.released].filter(Boolean).sort()[0];
      const sets = [...new Set([...(old && old.sets ? old.sets : []), ...g.sets])];
      // Die frisch geladenen Karteninfos sind aktueller; deutscher Text bleibt erhalten, falls er nur im alten Datensatz steht.
      const base = g.prints.find((p) => p.de) || g.standard;
      const rec = encodeOracle(base, { sets, rel, sp });
      if (old && !rec.dn && old.dn) Object.assign(rec, { dn: old.dn, dt: old.dt, dx: old.dx }) && delete rec.x;
      return rec;
    });
    await this.storage.putMany('oracle', updates);
    for (const g of groups) this.oracleCache.delete(g.identity);
    await this._finishSet(code, groups.map((g) => g.identity), prints.length, {});
    await this._reconcile(prints);
    this.bus.emit('set-loaded', code);
  }

  async _finishSet(code, identities, count, extra) {
    const status = { code, v: CARD_DATA_VERSION, loadedAt: this.now(), identities: [...new Set(identities)], prints: count, ...extra };
    await this.storage.put('setStatus', status);
    this.setStatus.set(code, status);
    this.summaries = null;
    this._overall = null;
    this._value = null;
    for (const id of [...this._prices.keys()]) if (this._prices.get(id).set === code) this._prices.delete(id);
    this.printCache.delete(code);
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

  // ---------- Datenpaket (wöchentlich von GitHub gebaut) ----------
  /** Manifest des Datenpakets oder null (kein Paket / offline). Wird pro Sitzung zwischengespeichert. */
  async packageManifest({ signal, fresh = false } = {}) {
    if (!this.pkg) return null;
    if (this.manifestCache && !fresh) return this.manifestCache;
    try { this.manifestCache = await this.pkg.manifest({ signal }); } catch { this.manifestCache = null; }
    return this.manifestCache;
  }

  async packageInfo() {
    const m = await this.storage.get('meta', 'package');
    return m ? m.value : null;
  }

  async _packageEntry(code, signal) {
    const installed = await this.packageInfo();
    if (!installed) return null;
    const m = await this.packageManifest({ signal });
    return m ? m.sets.find((s) => s.code === code) || null : null;
  }

  async _installPackageSet(entry, signal) {
    const raw = await this.pkg.set(entry, { signal });
    const records = [];
    const identities = [];
    for (const r of raw.slice(0, 20000)) {
      if (!r || r.set !== entry.code) continue;
      records.push(r);
      identities.push(r.identity);
    }
    const prints = await this._decodeRecords(records); // prüft jeden Datensatz
    const valid = new Set(prints.map((p) => p.id));
    await this.storage.deleteByIndex('cards', 'set', entry.code);
    await this.storage.putMany('cards', records.filter((r) => valid.has(r.id)));
    await this._finishSet(entry.code, prints.map((p) => p.identity), prints.length, { hash: entry.hash, pkg: true });
    await this._reconcile(prints);
    this.bus.emit('set-loaded', entry.code);
    return prints;
  }

  /**
   * Installiert bzw. aktualisiert das Datenpaket: Set-Liste, alle Karteninfos (deutsch, Englisch als Ersatz),
   * Bannlisten (aus den Legalitäten) und alle sichtbaren Sets. Nur geänderte Dateien werden geladen.
   * @returns {{ available, sets, skipped, bytes, failed }}
   */
  async installPackage({ signal, onProgress, onlyVisible = true } = {}) {
    const m = await this.packageManifest({ signal, fresh: true });
    if (!m) return { available: false };
    const step = (text, done, total) => onProgress && onProgress({ text, done, total });
    const installed = (await this.packageInfo()) || {};
    const hiddenNow = new Set(this.settings.hiddenSetTypes || []);
    if (installed.complete && installed.generatedAt === m.generatedAt && installed.oracleHash === m.oracle.hash
      && m.sets.every((e) => { const st = this.setStatus.get(e.code); const set = this.getSet(e.code); return (onlyVisible && set && hiddenNow.has(set.type)) || (st && st.v === CARD_DATA_VERSION && st.hash === e.hash); })) {
      await this.storage.put('meta', { key: 'weeklyUpdateAt', value: this.now() });
      return { available: true, sets: 0, skipped: m.sets.length, bytes: 0, failed: [], generatedAt: m.generatedAt, unchanged: true };
    }
    // Set-Liste aus dem Paket
    const sets = m.sets.map(validSet).filter(Boolean);
    if (sets.length) await this._saveSets(sets);
    let bytes = 0;
    // Karteninfos (einmal pro Karte)
    if (installed.oracleHash !== m.oracle.hash) {
      step('Lade Karteninfos…', 0, 1);
      const records = await this.pkg.oracle(m.oracle.hash, { signal });
      const clean = [];
      this.oracleCache.clear();
      // Dekodierte Datensätze bis zum Ende der Installation im Speicher halten:
      // spart beim Entpacken der Sets zehntausende einzelne Datenbankzugriffe.
      for (let i = 0; i < records.length; i++) {
        const r = records[i];
        const o = decodeOracle(r);
        if (o) { clean.push(r); this.oracleCache.set(o.identity, o); }
        if (i % 3000 === 2999) await new Promise((res) => setTimeout(res, 0)); // Oberfläche bleibt bedienbar
      }
      await this.storage.clear('oracle');
      await this.storage.putMany('oracle', clean);
      bytes += m.oracle.bytes;
      await this.storage.put('meta', { key: 'banlist', value: banlistFromOracle(clean, this.now()) });
      this.bus.emit('banlist', null);
    }
    // "complete" erst setzen, wenn alle Sets da sind – ein abgebrochener Download wird beim nächsten Start fortgesetzt.
    const info = { ...installed, generatedAt: m.generatedAt, oracleHash: m.oracle.hash, installedAt: this.now(), complete: false };
    await this.storage.put('meta', { key: 'package', value: info });
    // Sets (parallel laden, nur geänderte)
    const hidden = new Set(this.settings.hiddenSetTypes || []);
    const todo = m.sets.filter((e) => {
      const set = sets.find((s) => s.code === e.code);
      if (onlyVisible && set && hidden.has(set.type)) return false;
      const st = this.setStatus.get(e.code);
      return !(st && st.v === CARD_DATA_VERSION && st.hash === e.hash);
    });
    // Reihenfolge: zuerst Sets mit eigenen Karten, dann die neuesten – die sind sofort benutzbar,
    // während der Rest im Hintergrund weiterlädt.
    const mine = new Set(this.view().toArray().map((e) => e.set));
    const rel = new Map(sets.map((s) => [s.code, s.released || '']));
    todo.sort((a, b) => (mine.has(b.code) - mine.has(a.code)) || (rel.get(b.code) || '').localeCompare(rel.get(a.code) || ''));
    let done = 0;
    const failed = [];
    const queue = [...todo];
    const worker = async () => {
      while (queue.length) {
        if (signal && signal.aborted) return;
        const e = queue.shift();
        let ok = false;
        for (let attempt = 0; attempt < 3 && !ok; attempt++) {
          try { await this._installPackageSet(e, signal); bytes += Number(e.bytes) || 0; ok = true; } catch (err) {
            if (signal && signal.aborted) return;
            if (attempt === 2) { failed.push(e.code); console.warn('Set aus Kartenpaket fehlgeschlagen', e.code, err); }
            else await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          }
        }
        done++;
        step(`Sets: ${done} von ${todo.length}`, done, todo.length);
      }
    };
    await Promise.all(Array.from({ length: PACKAGE_PARALLEL }, worker));
    if (!(signal && signal.aborted) && failed.length === 0) {
      await this.storage.put('meta', { key: 'package', value: { ...info, complete: true } });
      await this.storage.put('meta', { key: 'weeklyUpdateAt', value: this.now() });
    }
    // Speicher wieder freigeben (bei Bedarf wird einzeln nachgeladen)
    if (this.oracleCache.size > 5000) this.oracleCache.clear();
    this.summaries = null;
    if (Object.keys(this.basics).length || this.linked.length) await this.resolveBasicIds().catch(() => {});
    this.bus.emit('package', { generatedAt: m.generatedAt });
    return { available: true, sets: done - failed.length, skipped: m.sets.length - todo.length, bytes, failed, generatedAt: m.generatedAt };
  }

  /** Lädt alle sichtbaren, noch nicht geladenen Sets – über das Datenpaket, sonst einzeln von Scryfall. */
  async downloadAllSets({ signal, onProgress, includeLoaded = false } = {}) {
    if (await this.packageManifest({ signal })) {
      const r = await this.installPackage({ signal, onProgress: ({ done, total, text }) => onProgress && onProgress({ done, total, current: { name: text } }) });
      return { done: r.sets, total: r.sets + r.failed.length, failed: r.failed, package: true };
    }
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
  /**
   * Alle Karten (eine Zusammenfassung je Karte). onPartial(liste) wird nach den ersten Karten aufgerufen,
   * damit die Ansicht schon etwas zeigen kann, während der Rest entpackt wird.
   */
  async getAllSummaries({ onPartial = null } = {}) {
    // Gleichzeitige Aufrufe teilen sich eine Berechnung.
    if (this.summaries) return this.summaries;
    if (onPartial) (this._partialListeners = this._partialListeners || new Set()).add(onPartial);
    if (!this._summariesP) this._summariesP = this._buildSummaries().finally(() => { this._summariesP = null; this._partialListeners = null; });
    return this._summariesP;
  }

  async _buildSummaries() {
    const setsByCode = new Map(this.sets.map((s) => [s.code, s]));
    const loaded = new Set([...this.setStatus.keys()]);
    const records = await this.storage.getAll('oracle');
    const out = [];
    // In Häppchen entpacken und dazwischen die Oberfläche atmen lassen (kein mehrsekündiges Einfrieren).
    for (let i = 0; i < records.length; i++) {
      const o = decodeOracle(records[i]);
      if (o) { o.sets = o.sets.filter((c) => loaded.has(c)); if (o.sets.length) { const s = oracleToSummary(o, setsByCode); if (s) out.push(s); } }
      records[i] = null;
      if (i % this.chunk === this.chunk - 1) {
        if (i === this.chunk - 1 && this._partialListeners) for (const f of this._partialListeners) { try { f(out.slice()); } catch { /* Ansicht weg */ } }
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    this.summaries = out;
    return out;
  }

  /** Alle bekannten Drucke einer Karten-Identität (aus allen geladenen Sets). */
  async printsForIdentity(identity) {
    return this._decodeRecords(await this.storage.getAllByIndex('cards', 'identity', identity));
  }

  /** Holt alle Drucke einer Karte über alle Sets von Scryfall und speichert sie. */
  async loadAllPrintsOf(oracleId, { signal } = {}) {
    if (!isUuid(oracleId)) return [];
    const prints = await this.api.fetchPrintsByOracle(oracleId, { signal });
    // Bereits vollständig geladene Sets behalten ihre Daten; neue Drucke werden ergänzt.
    const known = new Set((await this.storage.getMany('cards', prints.map((p) => p.id))).filter(Boolean).map((p) => p.id));
    const fresh = prints.filter((p) => !known.has(p.id));
    if (fresh.length) {
      await this.storage.putMany('cards', fresh.map(encodePrint));
      const ids = [...new Set(fresh.map((p) => p.identity))];
      const have = await this.storage.getMany('oracle', ids);
      const missing = ids.filter((id, i) => !have[i]).map((id) => fresh.find((p) => p.identity === id && p.de) || fresh.find((p) => p.identity === id));
      if (missing.length) await this.storage.putMany('oracle', missing.map((p) => encodeOracle(p)));
    }
    await this._reconcile(prints);
    return this._decodeRecords(await this.storage.getMany('cards', prints.map((p) => p.id)).then((r) => r.filter(Boolean)));
  }

  // ---------- Sammlung ----------
  async setCount(print, finish, n) {
    const before = this.collection.get(print.id);
    const prev = before ? { ...before.counts } : null;
    const meta = before ? entryMeta(before) : null;
    const entry = this.collection.setCount(print, finish, n, this.now());
    if (entry) await this.storage.put('collection', entry);
    else await this.storage.delete('collection', print.id);
    this._share(print.id, prev, entry ? entry.counts : null, entry ? entryMeta(entry) : meta);
    this.bus.emit('collection', print.identity);
    return entry;
  }

  // ---------- Gemeinsame Live-Sammlung ----------
  attachSync(sync) { this.sync = sync; }

  /** Eigene Änderung an die gemeinsame Sammlung weitergeben (falls verbunden). */
  _share(id, before, after, meta) {
    if (!this.sync || !this.sync.active) return;
    const d = diffCounts(before, after);
    if (!isZero(d)) this.sync.recordLocal(id, d, meta);
  }

  /** Alle Unterschiede zwischen zwei Ständen weitergeben (nach Import). */
  _shareDiff(beforeEntries, beforeBasics) {
    if (!this.sync || !this.sync.active) return;
    const ids = new Set([...beforeEntries.keys(), ...this.collection.entries.keys()]);
    for (const id of ids) {
      const a = beforeEntries.get(id); const b = this.collection.get(id);
      this._share(id, a && a.counts, b && b.counts, entryMeta(b || a));
    }
    for (const bl of BASIC_LANDS) {
      const d = (this.basics[bl.key] || 0) - (beforeBasics[bl.key] || 0);
      if (d) this.sync.recordLocal(basicRowId(bl.key), { nonfoil: d, foil: 0, etched: 0 }, null);
    }
  }

  /**
   * Stand vom Server übernehmen (wird NICHT zurückgesendet).
   * entries: komplette Einträge, remove: IDs, basics: Standardländer, replaceAll: alles andere entfernen.
   */
  async applyShared({ entries = [], remove = [], basics = null, replaceAll = false }) {
    if (replaceAll) {
      const keep = new Set(entries.map((e) => e.id));
      for (const id of [...this.collection.entries.keys()]) if (!keep.has(id)) remove.push(id);
    }
    for (const e of entries) this.collection.entries.set(e.id, e);
    for (const id of remove) this.collection.entries.delete(id);
    this.collection._index = null;
    if (entries.length) await this.storage.putMany('collection', entries);
    for (const id of remove) await this.storage.delete('collection', id);
    if (basics) {
      this.basics = sanitizeBasicCounts(basics);
      await this.storage.put('meta', { key: 'basics', value: this.basics });
      if (BASIC_LANDS.some((b) => this.basics[b.key] && !this.basicIds[b.key])) this.resolveBasicIds().catch(() => {});
    }
    this._view = null; this._ownView = null; this._value = null;
    this.bus.emit('collection', null);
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

  // ---------- Standardländer ----------
  /** Karten-Identität eines Standardlands aus den geladenen Daten ermitteln (einmalig, dann gespeichert). */
  async resolveBasicIds() {
    const missing = BASIC_LANDS.filter((b) => !this.basicIds[b.key]);
    if (!missing.length) return this.basicIds;
    const all = await this.getAllSummaries();
    let changed = false;
    for (const b of missing) {
      const hit = all.find((s) => s.name === b.key && isBasicType(s.typeLine));
      if (hit) { this.basicIds[b.key] = hit.identity; changed = true; }
    }
    if (changed) {
      await this.storage.put('meta', { key: 'basicIds', value: this.basicIds });
      this._view = null; this._ownView = null; this._value = null;
      this.bus.emit('collection', null);
    }
    return this.basicIds;
  }

  async setBasic(key, count) {
    if (!BASIC_LANDS.some((b) => b.key === key)) throw new RangeError('Kein Standardland: ' + key);
    const prev = this.basics[key] || 0;
    this.basics = sanitizeBasicCounts({ ...this.basics, [key]: count });
    await this.storage.put('meta', { key: 'basics', value: this.basics });
    const d = (this.basics[key] || 0) - prev;
    if (d && this.sync && this.sync.active) this.sync.recordLocal(basicRowId(key), { nonfoil: d, foil: 0, etched: 0 }, null);
    if (!this.basicIds[key]) await this.resolveBasicIds();
    this._view = null; this._ownView = null; this._value = null;
    this.bus.emit('collection', null);
    return this.basics[key] || 0;
  }

  /** Standardländer gesamt je Typ: frei gezählte + einzeln eingetragene Drucke (z. B. Full-Art aus Sets). */
  basicTotals() {
    const out = {};
    for (const b of BASIC_LANDS) out[b.key] = { generic: this.basics[b.key] || 0, prints: 0, total: 0 };
    for (const e of this.collection.toArray()) {
      const key = String(e.name || '').split(' // ')[0];
      if (out[key]) out[key].prints += totalOf(e);
    }
    for (const v of Object.values(out)) v.total = v.generic + v.prints;
    return out;
  }

  // ---------- Werte ----------
  /**
   * Wert der (angezeigten) Sammlung in EUR nach Scryfall-Preisen (Cardmarket-Trend), je Set und gesamt.
   * Karten ohne EUR-Preis werden gezählt, aber nicht bewertet. Frei gezählte Standardländer haben keinen Preis.
   */
  async collectionValue() {
    if (this._value) return this._value;
    const entries = this.view().toArray().filter((e) => !e.basic);
    // Preise einmal lesen und merken – danach rechnet jede Änderung nur noch im Speicher.
    const missing = entries.filter((e) => !this._prices.has(e.id)).map((e) => e.id);
    if (missing.length) {
      const recs = await this.storage.getMany('cards', missing);
      recs.forEach((r, i) => this._prices.set(missing[i], { set: r ? r.set : null, p: r && Array.isArray(r.p) ? r.p : [] }));
    }
    const records = entries.map((e) => this._prices.get(e.id));
    const bySet = new Map();
    let total = 0;
    let unpriced = 0;
    entries.forEach((e, i) => {
      const r = records[i];
      const p = r && Array.isArray(r.p) ? r.p : [];
      let v = 0;
      for (const [f, idx] of [['nonfoil', 0], ['foil', 1], ['etched', 2]]) {
        const n = e.counts[f] || 0;
        if (!n) continue;
        const price = typeof p[idx] === 'number' ? p[idx] : (f === 'etched' && typeof p[1] === 'number' ? p[1] : null);
        if (price === null) unpriced += n; else v += n * price;
      }
      total += v;
      bySet.set(e.set, (bySet.get(e.set) || 0) + v);
    });
    this._value = { total: Math.round(total * 100) / 100, bySet, unpriced };
    return this._value;
  }

  /** Wie viele aller Magic-Karten (verschiedene Karten in den angezeigten Set-Typen) habe ich? */
  async overallProgress() {
    if (this._overall) return this._overall;
    // Alle verschiedenen Karten der sichtbaren, geladenen Sets – direkt aus den Set-Status im Speicher
    // (früher wurden dafür alle ~38.000 Kartendatensätze aus der Datenbank gelesen).
    const hidden = new Set(this.settings.hiddenSetTypes || []);
    const all = new Set();
    for (const s of this.sets) {
      if (hidden.has(s.type)) continue;
      const st = this.setStatus.get(s.code);
      if (st && Array.isArray(st.identities)) for (const id of st.identities) all.add(id);
    }
    const view = this.view();
    let owned = 0;
    for (const id of all) if (view.ownsIdentity(id)) owned++;
    const total = all.size;
    this._overall = { owned, total, percent: total ? Math.round((owned / total) * 1000) / 10 : 0 };
    return this._overall;
  }

  // ---------- Sammlungen verbinden ----------
  async getProfile() {
    if (!this.profile) {
      this.profile = { id: globalThis.crypto.randomUUID(), name: '' };
      await this.storage.put('meta', { key: 'profile', value: this.profile });
    }
    return this.profile;
  }

  async setProfileName(name) {
    const p = await this.getProfile();
    this.profile = { ...p, name: cleanProfileName(name) };
    await this.storage.put('meta', { key: 'profile', value: this.profile });
    return this.profile;
  }

  /** Teilen-Datei der eigenen Sammlung (zum Schicken an die verbundene Person). */
  async exportShare() {
    const profile = await this.getProfile();
    const entries = this.collection.toArray().map(({ id, identity, name, set, cn, standard, stdFinish, score, img, imgDe, counts, updatedAt }) => ({ id, identity, name, set, cn, standard, stdFinish, score, img, imgDe, counts, updatedAt }));
    return JSON.stringify(await buildShare({ profile, entries, basics: this.basics }, new Date(this.now())));
  }

  /** Geteilte Sammlung einer anderen Person hinzufügen oder aktualisieren (gleiche Person = ersetzen). */
  async importShare(text) {
    const r = await parseShare(text);
    if (!r.ok) return r;
    const own = await this.getProfile();
    if (r.profile.id === own.id) return { ok: false, errors: ['Das ist deine eigene Sammlung'] };
    const entry = { id: r.profile.id, name: r.profile.name, entries: r.entries, basics: r.basics, exportedAt: r.exportedAt, importedAt: this.now() };
    const i = this.linked.findIndex((p) => p.id === entry.id);
    const updated = i >= 0;
    if (updated) this.linked[i] = entry; else this.linked.push(entry);
    if (this.linked.length > 10) return { ok: false, errors: ['Höchstens 10 verbundene Sammlungen'] };
    await this.storage.put('meta', { key: 'linked', value: this.linked });
    if (Object.keys(r.basics).length) await this.resolveBasicIds().catch(() => {});
    this._view = null; this._ownView = null; this._value = null;
    this.bus.emit('collection', null);
    return { ok: true, updated, profile: r.profile, cards: r.entries.length };
  }

  async removeLinked(id) {
    this.linked = this.linked.filter((p) => p.id !== id);
    await this.storage.put('meta', { key: 'linked', value: this.linked });
    this._view = null; this._ownView = null; this._value = null;
    this.bus.emit('collection', null);
  }

  /** Wer aus den verbundenen Sammlungen hat diesen Druck? [{ name, counts }] */
  linkedCountsFor(printId) {
    const out = [];
    for (const p of this.linked) {
      const e = p.entries.find((x) => x.id === printId);
      if (e && totalOf(e) > 0) out.push({ name: p.name, counts: e.counts });
    }
    return out;
  }

  /** Wer aus den verbundenen Sammlungen hat diese Karte (egal welcher Druck/welches Set)? [{ name, copies }] */
  linkedCopiesFor(identity) {
    const out = [];
    for (const p of this.linked) {
      let copies = p.entries.filter((x) => x.identity === identity).reduce((s, e) => s + totalOf(e), 0);
      for (const b of BASIC_LANDS) if (this.basicIds[b.key] === identity) copies += p.basics[b.key] || 0;
      if (copies > 0) out.push({ name: p.name, copies });
    }
    return out;
  }

  // ---------- Ganze Sammlung als Liste exportieren ----------
  /**
   * @param {'text'|'csv'} format  text = "4 Lightning Bolt" (alle Varianten zusammengefasst), csv = je Druck und Finish
   * @param {'own'|'all'} scope    nur meine oder inkl. verbundener Sammlungen
   */
  exportCollectionList({ format = 'text', scope = 'own' } = {}) {
    const col = scope === 'all' ? this.view() : this.ownView();
    const entries = col.toArray();
    const nameOf = (e) => String(e.name || '').split(' // ')[0] || null;
    if (format === 'csv') {
      const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const rows = ['Count,Name,Edition,Collector Number,Foil'];
      const sorted = entries.filter(nameOf).sort((a, b) => nameOf(a).localeCompare(nameOf(b)) || String(a.set).localeCompare(String(b.set)));
      for (const e of sorted) {
        for (const [f, label] of [['nonfoil', ''], ['foil', 'foil'], ['etched', 'etched']]) {
          const n = e.counts[f] || 0;
          if (n > 0) rows.push([n, q(nameOf(e)), e.basic ? '' : e.set, e.basic ? '' : q(e.cn), label].join(','));
        }
      }
      return rows.join('\n') + '\n';
    }
    const byName = new Map();
    for (const e of entries) {
      const n = nameOf(e);
      if (!n) continue;
      byName.set(n, (byName.get(n) || 0) + totalOf(e));
    }
    return [...byName.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([n, c]) => `${c} ${n}`).join('\n') + '\n';
  }

  // ---------- Ausgaben ----------
  async listExpenses() {
    return (await this.storage.getAll('expenses')).map(sanitizeExpense).filter(Boolean)
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  }

  async saveExpense(expense) {
    const clean = sanitizeExpense({ createdAt: this.now(), ...expense });
    if (!clean) throw new Error('Ungültige Ausgabe');
    await this.storage.put('expenses', clean);
    this.bus.emit('expenses', clean.id);
    return clean;
  }

  async deleteExpense(id) {
    await this.storage.delete('expenses', id);
    this.bus.emit('expenses', id);
  }

  async expenseSummary() {
    return summarizeExpenses(await this.listExpenses());
  }

  /** Zuletzt bezahlter Boosterpreis für ein Set (zum Vorausfüllen). */
  async lastBoosterPrice(set) {
    const hit = (await this.listExpenses()).find((e) => e.category === 'booster' && e.set === set && e.qty > 0);
    return hit ? Math.round(hit.cents / hit.qty) : null;
  }

  // ---------- Decks ----------
  async listDecks() {
    return (await this.storage.getAll('decks')).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async getDeck(id) {
    return sanitizeDeck(await this.storage.get('decks', id));
  }

  async saveDeck(deck) {
    const clean = sanitizeDeck({ ...deck, updatedAt: this.now() });
    if (!clean) throw new Error('Ungültiges Deck');
    await this.storage.put('decks', clean);
    this.bus.emit('decks', clean.id);
    return clean;
  }

  async deleteDeck(id) {
    await this.storage.delete('decks', id);
    this.bus.emit('decks', id);
  }

  /** Anzahl Exemplare einer Karte in der Sammlung (alle Varianten und Sets zusammen). */
  ownedCopies(identity) {
    const slot = this.view().identityIndex().get(identity);
    return slot ? slot.total : 0;
  }

  /** Karten-Lookup (Identität → Zusammenfassung) für Deckprüfung und Export. */
  async cardLookup() {
    return new Map((await this.getAllSummaries()).map((s) => [s.identity, flattenSummary(s)]));
  }

  /** Sucht eine Karte per Name (englisch oder deutsch) in den geladenen Daten, sonst bei Scryfall. */
  async findCardByName(name, { online = true } = {}) {
    const q = String(name || '').trim().toLowerCase();
    if (!q) return null;
    const front = (n) => String(n || '').toLowerCase();
    const all = await this.getAllSummaries();
    const hit = all.find((s) => front(s.name) === q || front(s.name).split(' // ')[0] === q || front(s.standard.de && s.standard.de.name) === q);
    if (hit) return flattenSummary(hit);
    if (!online || !this.api.fetchNamed) return null;
    const cache = (await this.storage.get('meta', 'namedCards')) || { key: 'namedCards', value: {} };
    if (cache.value[q]) return cache.value[q];
    const card = await this.api.fetchNamed(String(name).trim());
    if (!card) return null;
    const flat = flattenSummary(summarize(buildGroups([{ ...card, isStandard: true }], 'set')[0]));
    cache.value[q] = flat;
    await this.storage.put('meta', cache);
    return flat;
  }

  /** Alle Formate, die in den geladenen Karten vorkommen (neue Formate erscheinen so automatisch). */
  async knownFormats() {
    const keys = new Set(Object.keys(FORMATS));
    for (const s of await this.getAllSummaries()) for (const k of Object.keys(s.standard.legalities || {})) if (!DIGITAL_FORMATS.has(k)) keys.add(k);
    return [...keys];
  }

  // ---------- Bannlisten & wöchentliches Update ----------
  async getBanlist() {
    const m = await this.storage.get('meta', 'banlist');
    return m ? m.value : null;
  }

  async refreshBanlists({ signal, formats = null } = {}) {
    const list = { fetchedAt: this.now(), formats: {} };
    const keys = formats || Object.keys(FORMATS).filter((f) => !FORMATS[f].noLegality);
    for (const f of keys) {
      if (signal && signal.aborted) break;
      try { list.formats[f] = await this.api.fetchBanlist(f, { signal }); } catch (err) { if (signal && signal.aborted) break; }
    }
    if (Object.keys(list.formats).length) {
      await this.storage.put('meta', { key: 'banlist', value: list });
      this.bus.emit('banlist', list);
    }
    return list;
  }

  async lastUpdate() {
    const m = await this.storage.get('meta', 'weeklyUpdateAt');
    return m ? m.value : 0;
  }

  /** Ist das wöchentliche Update fällig? */
  async updateDue() {
    return this.settings.autoUpdate !== false && this.now() - (await this.lastUpdate()) >= WEEK_MS;
  }

  /**
   * Wöchentliches Update: Set-Liste (neue Sets), Bannlisten, neue Sets herunterladen (falls man schon Sets geladen hat)
   * und veraltete Sets neu laden (Legalitäten, Bilder, Preise, deutsche Daten). Läuft in Etappen.
   */
  async runWeeklyUpdate({ signal, onProgress, force = false } = {}) {
    if (!force && !(await this.updateDue())) return { skipped: true };
    const report = { newSets: [], refreshed: 0, banlists: 0, failed: [] };
    const step = (text, done = 0, total = 0) => onProgress && onProgress({ text, done, total });
    const before = new Set(this.sets.map((s) => s.code));
    // Bevorzugt: wöchentlich gebautes Datenpaket (neue Sets mit Bildern, Bannlisten, Legalitäten, Preise).
    if (await this.packageInfo() && await this.packageManifest({ signal, fresh: true })) {
      step('Prüfe Kartenpaket…');
      const r = await this.installPackage({ signal, onProgress });
      report.newSets = this.visibleSets().filter((s) => !before.has(s.code) && before.size > 0).map((s) => s.code);
      report.refreshed = r.sets;
      report.failed = r.failed;
      report.banlists = Object.keys(((await this.getBanlist()) || { formats: {} }).formats).length;
      report.remaining = 0;
      report.package = true;
      if (!(signal && signal.aborted) && !r.failed.length) await this.storage.put('meta', { key: 'weeklyUpdateAt', value: this.now() });
      step('Fertig', 1, 1);
      this.bus.emit('weekly-update', report);
      return report;
    }
    step('Set-Liste wird aktualisiert…');
    await this.refreshSets({ force: true, signal });
    const anyLoaded = this.visibleSets().some((s) => this.setStatus.has(s.code));
    report.newSets = this.visibleSets().filter((s) => !before.has(s.code) && before.size > 0).map((s) => s.code);
    step('Bannlisten werden geladen…');
    const bl = await this.refreshBanlists({ signal });
    report.banlists = Object.keys(bl.formats).length;
    const stale = anyLoaded ? this.visibleSets().filter((s) => {
      const st = this.setStatus.get(s.code);
      return report.newSets.includes(s.code) || (st && (st.v !== CARD_DATA_VERSION || this.now() - st.loadedAt >= WEEK_MS));
    }).sort((a, b) => (this.setStatus.get(a.code)?.loadedAt || 0) - (this.setStatus.get(b.code)?.loadedAt || 0))
      .slice(0, STALE_SETS_PER_RUN) : [];
    let done = 0;
    for (const s of stale) {
      if (signal && signal.aborted) break;
      step(`Aktualisiere ${s.name}…`, done, stale.length);
      try { await this.getSetPrints(s.code, { force: true, signal }); report.refreshed++; } catch { if (signal && signal.aborted) break; report.failed.push(s.code); }
      done++;
    }
    const remaining = anyLoaded ? this.visibleSets().filter((s) => { const st = this.setStatus.get(s.code); return st && this.now() - st.loadedAt >= WEEK_MS; }).length : 0;
    if (!(signal && signal.aborted) && remaining === 0) await this.storage.put('meta', { key: 'weeklyUpdateAt', value: this.now() });
    report.remaining = remaining;
    step('Fertig', stale.length, stale.length);
    this.bus.emit('weekly-update', report);
    return report;
  }

  // ---------- Backup ----------
  async exportJson() {
    const packs = (await this.storage.getAll('packs')).map(({ pid, ...rest }) => rest);
    const decks = await this.storage.getAll('decks');
    const expenses = await this.storage.getAll('expenses');
    const doc = await buildExport({ entries: this.collection.toArray(), packs, settings: this.settings, decks, basics: this.basics, expenses }, new Date(this.now()));
    return JSON.stringify(doc, null, 1);
  }

  /** @param {'merge'|'replace'} mode */
  async importJson(text, mode = 'merge') {
    const result = await parseImport(text);
    if (!result.ok) return result;
    const { entries, packs, settings, decks = [], basics = {}, expenses = [] } = result.data;
    const beforeEntries = new Map([...this.collection.entries].map(([k, v]) => [k, { ...v, counts: { ...v.counts } }]));
    const beforeBasics = { ...this.basics };
    if (mode === 'replace') {
      await this.storage.clear('collection');
      await this.storage.clear('packs');
      await this.storage.clear('decks');
      await this.storage.clear('expenses');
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
    await this.storage.putMany('decks', decks);
    await this.storage.putMany('expenses', expenses);
    if (expenses.length) this.bus.emit('expenses', null);
    if (Object.keys(basics).length) {
      this.basics = mode === 'replace' ? basics : sanitizeBasicCounts(Object.fromEntries(BASIC_LANDS.map((b) => [b.key, Math.max(this.basics[b.key] || 0, basics[b.key] || 0)])));
      await this.storage.put('meta', { key: 'basics', value: this.basics });
    } else if (mode === 'replace') { this.basics = {}; await this.storage.delete('meta', 'basics'); }
    if (decks.length) this.bus.emit('decks', null);
    if (mode === 'replace') await this.updateSettings(settings);
    this._shareDiff(beforeEntries, beforeBasics);
    this.bus.emit('collection', null);
    return result;
  }

  // ---------- Aufräumen ----------
  async clearCache() {
    for (const s of ['cards', 'setStatus', 'oracle', 'sets']) await this.storage.clear(s);
    await this.storage.delete('meta', 'setsFetchedAt');
    await this.storage.delete('meta', 'package');
    this.setStatus.clear();
    this.oracleCache.clear();
    this._prices.clear();
    this._overall = null;
    this.manifestCache = null;
    this.printCache.clear();
    this.summaries = null;
    this.sets = [];
    this.bus.emit('sets', []);
  }

  async wipeAll() {
    if (this.sync && this.sync.active) await this.sync.leave().catch(() => {});
    await this.clearCache();
    await this.storage.clear('collection');
    await this.storage.clear('packs');
    await this.storage.clear('decks');
    await this.storage.clear('expenses');
    await this.storage.clear('meta');
    this.collection = new Collection();
    this.settings = { ...DEFAULT_SETTINGS };
    this.basics = {}; this.basicIds = {}; this.profile = null; this.linked = []; this._view = null; this._ownView = null; this._value = null;
    this.bus.emit('collection', null);
    this.bus.emit('settings', this.settings);
  }
}

/** Zusammenfassung → flaches Kartenobjekt (für Decks, Formate, Spiel). */
export function flattenSummary(s) {
  const st = s.standard || {};
  return {
    identity: s.identity, oracleId: st.oracleId || null, name: s.name, typeLine: s.typeLine || st.typeLine || '',
    oracleText: st.oracleText || '', manaCost: st.manaCost || '', cmc: s.cmc || 0, colors: s.colors || [],
    colorIdentity: st.colorIdentity || [], rarity: s.rarity, legalities: st.legalities || {}, keywords: s.keywords || [],
    power: st.power || '', toughness: st.toughness || '', producedMana: st.producedMana || [], img: st.img || null,
    de: st.de || null, standard: st, sets: s.sets || [],
  };
}

/** Bannlisten aus den Legalitäten des Datenpakets ableiten (gleiche Form wie refreshBanlists). */
export function banlistFromOracle(records, now = Date.now()) {
  const formats = {};
  for (const f of LEG_ORDER) formats[f] = { banned: [], restricted: [] };
  for (const r of records) {
    const o = decodeOracle(r);
    if (!o || !o.oracleId) continue;
    for (const f of LEG_ORDER) {
      if (o.legalities[f] === 'banned') formats[f].banned.push(o.oracleId);
      else if (o.legalities[f] === 'restricted') formats[f].restricted.push(o.oracleId);
    }
  }
  return { fetchedAt: now, formats, source: 'package' };
}

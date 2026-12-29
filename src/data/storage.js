// Speicher-Adapter. Die App spricht nur diese Schnittstelle an:
//   get, getAll, getAllByIndex, put, putMany, delete, deleteByIndex, clear, count
// IndexedDbAdapter für den Browser, MemoryAdapter für Tests (oder als Fallback im privaten Modus).
import { DB_NAME, DB_VERSION } from '../config.js';

export const STORES = Object.freeze({
  meta: { keyPath: 'key' },
  sets: { keyPath: 'code' },
  cards: { keyPath: 'id', indexes: { set: 'set', identity: 'identity' } },
  setStatus: { keyPath: 'code' },
  oracle: { keyPath: 'identity' },
  collection: { keyPath: 'id', indexes: { identity: 'identity' } },
  packs: { keyPath: 'pid', autoIncrement: true },
  decks: { keyPath: 'id' },
  expenses: { keyPath: 'id', indexes: { date: 'date' } },
});

/** Welche Stores mit welcher Datenbankversion dazugekommen sind. */
const STORES_BY_VERSION = {
  1: ['meta', 'sets', 'cards', 'setStatus', 'identities', 'collection', 'packs'],
  2: ['decks'],
  3: ['oracle'],
  4: ['expenses'],
};
/** Stores früherer Versionen (nur noch für die Migration nötig). */
const LEGACY_STORES = { identities: { keyPath: 'identity' } };

function createStores(db, names) {
  for (const name of names) {
    const def = STORES[name] || LEGACY_STORES[name];
    if (db.objectStoreNames.contains(name)) continue;
    const store = db.createObjectStore(name, { keyPath: def.keyPath, autoIncrement: !!def.autoIncrement });
    for (const [idx, path] of Object.entries(def.indexes || {})) store.createIndex(idx, path, { unique: false });
  }
}

/**
 * Datenbank-Migrationen. Index = Zielversion. Neue Version: DB_VERSION erhöhen und Schritt anhängen.
 * Jeder Schritt bekommt (db, tx) und darf Stores/Indizes anlegen oder Daten umbauen.
 */
export const DB_MIGRATIONS = [
  null,
  (db) => createStores(db, STORES_BY_VERSION[1]),
  (db) => createStores(db, STORES_BY_VERSION[2]), // 2.0: Decks
  (db, tx) => { // 3.0: kompaktes Format – alter Karten-Cache wird verworfen (Sammlung, Decks, Einstellungen bleiben)
    if (db.objectStoreNames.contains('identities')) db.deleteObjectStore('identities');
    createStores(db, STORES_BY_VERSION[3]);
    tx.objectStore('cards').clear();
    tx.objectStore('setStatus').clear();
  },
  (db) => createStores(db, STORES_BY_VERSION[4]), // 3.3: Ausgaben
];

const req = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const txDone = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error('Transaktion abgebrochen'));
});

export class IndexedDbAdapter {
  static async open(idb = globalThis.indexedDB, name = DB_NAME) {
    if (!idb) throw new Error('IndexedDB nicht verfügbar');
    const open = idb.open(name, DB_VERSION);
    open.onupgradeneeded = (ev) => {
      const db = open.result;
      for (let v = ev.oldVersion + 1; v <= DB_VERSION; v++) DB_MIGRATIONS[v](db, open.transaction);
    };
    const db = await req(open);
    db.onversionchange = () => db.close(); // andere Tabs mit neuer Version nicht blockieren
    return new IndexedDbAdapter(db);
  }

  constructor(db) { this.db = db; }

  async _run(store, mode, fn) {
    const tx = this.db.transaction(store, mode);
    const result = fn(tx.objectStore(store));
    const value = result instanceof IDBRequest ? await req(result) : result;
    await txDone(tx);
    return value;
  }

  get(store, key) { return this._run(store, 'readonly', (s) => s.get(key)).then((v) => v ?? null); }
  async getMany(store, keys) {
    const tx = this.db.transaction(store, 'readonly');
    const s = tx.objectStore(store);
    const out = await Promise.all(keys.map((k) => req(s.get(k))));
    await txDone(tx);
    return out.map((v) => v ?? null);
  }
  getAll(store) { return this._run(store, 'readonly', (s) => s.getAll()); }
  getAllByIndex(store, index, value) { return this._run(store, 'readonly', (s) => s.index(index).getAll(value)); }
  put(store, value) { return this._run(store, 'readwrite', (s) => s.put(value)); }
  delete(store, key) { return this._run(store, 'readwrite', (s) => s.delete(key)); }
  clear(store) { return this._run(store, 'readwrite', (s) => s.clear()); }
  count(store) { return this._run(store, 'readonly', (s) => s.count()); }

  async putMany(store, values) {
    // Große Mengen in Blöcken schreiben: jedes put() serialisiert sofort – 38.000 auf einmal frieren die Oberfläche ein.
    const CHUNK = 2000;
    for (let i = 0; i < values.length || i === 0; i += CHUNK) {
      const tx = this.db.transaction(store, 'readwrite');
      const s = tx.objectStore(store);
      for (const v of values.slice(i, i + CHUNK)) s.put(v);
      await txDone(tx);
      if (i + CHUNK < values.length) await new Promise((r) => setTimeout(r, 0));
    }
  }

  async deleteByIndex(store, index, value) {
    const tx = this.db.transaction(store, 'readwrite');
    const keys = await req(tx.objectStore(store).index(index).getAllKeys(value));
    for (const k of keys) tx.objectStore(store).delete(k);
    await txDone(tx);
  }
}

/** Speicher im Arbeitsspeicher – gleiche Schnittstelle, für Tests und als Notlösung. */
export class MemoryAdapter {
  constructor() {
    this.stores = new Map(Object.keys(STORES).map((k) => [k, new Map()]));
    this.autoId = 0;
  }
  _s(name) { const s = this.stores.get(name); if (!s) throw new Error('Unbekannter Store: ' + name); return s; }
  _key(store, value) {
    const def = STORES[store];
    if (value[def.keyPath] === undefined && def.autoIncrement) value[def.keyPath] = ++this.autoId;
    return value[def.keyPath];
  }
  clone(v) { return v == null ? v : structuredClone(v); }
  async get(store, key) { return this.clone(this._s(store).get(key) ?? null); }
  async getMany(store, keys) { return keys.map((k) => this.clone(this._s(store).get(k) ?? null)); }
  async getAll(store) { return [...this._s(store).values()].map((v) => this.clone(v)); }
  async getAllByIndex(store, index, value) {
    const path = STORES[store].indexes[index];
    return [...this._s(store).values()].filter((v) => v[path] === value).map((v) => this.clone(v));
  }
  async put(store, value) { const v = this.clone(value); const k = this._key(store, v); this._s(store).set(k, v); return k; }
  async putMany(store, values) { for (const v of values) await this.put(store, v); }
  async delete(store, key) { this._s(store).delete(key); }
  async deleteByIndex(store, index, value) {
    const path = STORES[store].indexes[index];
    for (const [k, v] of this._s(store)) if (v[path] === value) this._s(store).delete(k);
  }
  async clear(store) { this._s(store).clear(); }
  async count(store) { return this._s(store).size; }
}

/** Öffnet IndexedDB; fällt bei Problemen (z. B. privater Modus) auf den Arbeitsspeicher zurück. */
export async function openStorage() {
  try {
    return { adapter: await IndexedDbAdapter.open(), persistent: true };
  } catch (err) {
    console.warn('IndexedDB nicht nutzbar, verwende Arbeitsspeicher', err);
    return { adapter: new MemoryAdapter(), persistent: false };
  }
}

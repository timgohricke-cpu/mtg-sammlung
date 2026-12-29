// Gemeinsame Live-Sammlung: hält die lokale Sammlung mit einem Raum auf dem Server synchron.
// Lokal wird sofort geändert (funktioniert auch offline); die Änderung wandert als Differenz in die
// Warteschlange und wird gesendet, sobald eine Verbindung besteht. Änderungen der anderen kommen live.
import { SYNC_SERVER } from '../config.js';
import { isUuid, safeText } from '../core/security.js';
import { Outbox, validRow, buildEntry, addCounts, basicKeyOf, basicRowId, collectionAsItems, normalizeRoomCode, newRoomCode, validServerConfig, entryMeta, zeroCounts } from '../core/sync.js';
import { createSupabaseTransport, SyncError } from './supabaseTransport.js';

const RETRY_MS = [2000, 5000, 15000, 30000, 60000];
const asSyncError = (err) => (err instanceof SyncError ? err : new SyncError(err));

export class SyncService {
  constructor({ repo, transportFactory = createSupabaseTransport, defaultServer = SYNC_SERVER, win = globalThis.window, newId = () => globalThis.crypto.randomUUID(), flushDelay = 250 }) {
    this.flushDelay = flushDelay; // Änderungen kurz sammeln, dann gemeinsam senden
    this.repo = repo;
    this.storage = repo.storage;
    this.bus = repo.bus;
    this.transportFactory = transportFactory;
    this.defaultServer = defaultServer;
    this.win = win;
    this.newId = newId;
    this.room = null;      // { id, name, code, members }
    this.server = null;    // eigener Server aus den Einstellungen
    this.outbox = new Outbox();
    this.rows = new Map(); // id -> gültige Server-Zeile (höchste rev)
    this.status = 'off';   // off | connecting | live | offline | error
    this.error = null;
    this.lastSync = null;
    this.transport = null;
    this._unsub = null;
    this._retry = 0;
    this._retryTimer = null;
    this._flushing = null;
    this._connecting = null;
    this._flushTimer = null;
  }

  async init() {
    const meta = async (k) => { const m = await this.storage.get('meta', k); return m ? m.value : null; };
    const saved = await meta('sync');
    if (saved) {
      this.server = validServerConfig(saved.server);
      if (saved.room && isUuid(saved.room.id) && normalizeRoomCode(saved.room.code)) this.room = { ...saved.room, name: safeText(saved.room.name, 40) };
    }
    this.outbox = new Outbox(await meta('syncOutbox'));
    this.repo.attachSync(this);
    if (this.win && this.win.addEventListener) {
      this.win.addEventListener('online', () => this.reconnect());
      this.win.document && this.win.document.addEventListener('visibilitychange', () => {
        if (this.win.document.visibilityState === 'visible' && this.room && this.status !== 'live') this.reconnect();
      });
    }
    if (this.room) this.connect();
    return this;
  }

  get active() { return !!this.room; }
  serverConfig() { return this.server || validServerConfig(this.defaultServer); }
  get hasServer() { return !!this.serverConfig(); }
  get customServer() { return !!this.server; }

  state() {
    return { status: this.status, error: this.error, room: this.room, pending: this.outbox.size, lastSync: this.lastSync, hasServer: this.hasServer };
  }

  _emit() { this.bus.emit('sync', this.state()); }
  _setStatus(status, error = null) { this.status = status; this.error = error; this._emit(); }

  async _save() {
    await this.storage.put('meta', { key: 'sync', value: { room: this.room, server: this.server } });
  }
  async _saveOutbox() {
    await this.storage.put('meta', { key: 'syncOutbox', value: this.outbox.toJSON() });
  }

  async setServer(cfg) {
    if (cfg === null) { this.server = null; } else {
      const v = validServerConfig(cfg);
      if (!v) throw new Error('Bitte die Projekt-URL (https://….supabase.co) und den „anon“/„publishable“-Schlüssel eintragen.');
      this.server = v;
    }
    this.transport = null;
    await this._save();
    this._emit();
  }

  async _transport() {
    if (this.transport) return this.transport;
    const cfg = this.serverConfig();
    if (!cfg) throw new Error('Es ist noch kein Server für die gemeinsame Sammlung eingerichtet.');
    this.transport = await this.transportFactory(cfg);
    return this.transport;
  }

  _label() { return (this.repo.profile && this.repo.profile.name) || ''; }

  // ---------- Raum anlegen / beitreten / verlassen ----------

  /** Neue gemeinsame Sammlung – die eigenen Karten kommen hinein. */
  async create(name) {
    if (this.room) throw new Error('Du bist schon in einer gemeinsamen Sammlung.');
    const t = await this._transport();
    await t.ensureSession().catch((e) => { throw asSyncError(e); });
    const code = newRoomCode();
    const res = await t.createRoom(code, safeText(String(name || '').trim(), 40) || 'Gemeinsame Sammlung', this._label()).catch((e) => { throw asSyncError(e); });
    this._enter(res, code);
    this.outbox.clear();
    for (const it of collectionAsItems(this.repo.collection.toArray(), this.repo.basics)) this.outbox.add(it.id, it, it.meta);
    await Promise.all([this._save(), this._saveOutbox()]);
    await this.connect();
    return this.room;
  }

  /**
   * Beitreten. mode 'add' = eigene Karten dazuzählen, 'replace' = nur die gemeinsame übernehmen
   * (die bisherige eigene Sammlung wird gesichert und kann nach dem Verlassen wiederhergestellt werden).
   */
  async join(input, { mode = 'add' } = {}) {
    if (this.room) throw new Error('Du bist schon in einer gemeinsamen Sammlung.');
    const code = normalizeRoomCode(input);
    if (!code) throw new Error('Der Code hat 16 Zeichen (Buchstaben und Zahlen), z. B. ABCD-EFGH-JKLM-NPQR.');
    const t = await this._transport();
    await t.ensureSession().catch((e) => { throw asSyncError(e); });
    const res = await t.joinRoom(code, this._label()).catch((e) => { throw asSyncError(e); });
    this.outbox.clear();
    if (mode === 'replace') {
      await this.storage.put('meta', { key: 'syncBackup', value: { entries: this.repo.collection.toArray(), basics: { ...this.repo.basics }, at: Date.now() } });
    } else {
      for (const it of collectionAsItems(this.repo.collection.toArray(), this.repo.basics)) this.outbox.add(it.id, it, it.meta);
    }
    this._enter(res, code);
    await Promise.all([this._save(), this._saveOutbox()]);
    await this.connect({ replace: true });
    return this.room;
  }

  _enter(res, code) {
    if (!res || !isUuid(res.id)) throw new SyncError({ message: 'Ungültige Antwort vom Server' });
    this.room = { id: res.id, name: safeText(res.name, 40) || 'Gemeinsame Sammlung', code, members: Number(res.members) || 1 };
    this.rows.clear();
  }

  /** Verlassen: die Karten bleiben auf diesem Handy als eigene Sammlung erhalten. */
  async leave({ server = true } = {}) {
    const room = this.room;
    if (!room) return;
    if (this.outbox.size && this.status === 'live') await this.flush().catch(() => {});
    this._disconnect();
    if (server) { try { const t = await this._transport(); await t.leaveRoom(room.id); } catch { /* offline: Mitgliedschaft bleibt, schadet nicht */ } }
    this.room = null;
    this.outbox.clear();
    this.rows.clear();
    await Promise.all([this._save(), this._saveOutbox()]);
    this._setStatus('off');
  }

  async backupInfo() {
    const b = await this.storage.get('meta', 'syncBackup');
    return b && b.value ? { entries: b.value.entries.length, at: b.value.at } : null;
  }

  async restoreBackup() {
    if (this.room) throw new Error('Erst die gemeinsame Sammlung verlassen.');
    const b = await this.storage.get('meta', 'syncBackup');
    if (!b || !b.value) return false;
    await this.repo.applyShared({ entries: b.value.entries, basics: b.value.basics, replaceAll: true });
    await this.storage.delete('meta', 'syncBackup');
    return true;
  }

  // ---------- Verbindung ----------

  reconnect() { if (this.room) { this._retry = 0; this.connect(); } }

  connect({ replace = true } = {}) {
    if (!this.room) return Promise.resolve();
    if (this._connecting) return this._connecting;
    clearTimeout(this._retryTimer);
    this._setStatus('connecting');
    this._connecting = (async () => {
      const room = this.room;
      try {
        const t = await this._transport();
        await t.ensureSession();
        const info = await t.joinRoom(room.code, this._label()); // stellt die Mitgliedschaft sicher (z. B. nach neuer Anmeldung)
        if (this.room !== room) return;
        if (info && info.id && info.id !== room.id) throw new SyncError({ message: 'room not found', code: 'P0002' });
        room.members = Number(info && info.members) || room.members;
        room.name = safeText(info && info.name, 40) || room.name;
        if (this._unsub) this._unsub();
        this._unsub = t.subscribe(room.id, (row) => this._ingest([row]), (st) => this._onChannel(st));
        const rows = await t.pull(room.id);
        if (this.room !== room) return;
        await this._ingest(rows, { replaceAll: replace });
        this._retry = 0;
        this.lastSync = Date.now();
        this._setStatus('live');
        await this._save();
        await this.flush();
      } catch (raw) {
        if (this.room !== room) return;
        const err = asSyncError(raw);
        const permanent = err && err.permanent;
        this._setStatus(permanent ? 'error' : 'offline', err.message || String(err));
        if (!permanent) this._scheduleRetry();
      } finally {
        this._connecting = null;
      }
    })();
    return this._connecting;
  }

  _onChannel(st) {
    if (st === 'live') return;
    if (this.status === 'live') { this._setStatus('offline', 'Live-Verbindung unterbrochen'); this._scheduleRetry(); }
  }

  _scheduleRetry() {
    clearTimeout(this._retryTimer);
    const ms = RETRY_MS[Math.min(this._retry++, RETRY_MS.length - 1)];
    this._retryTimer = setTimeout(() => this.connect(), ms);
    if (this._retryTimer && this._retryTimer.unref) this._retryTimer.unref();
  }

  _disconnect() {
    clearTimeout(this._retryTimer);
    clearTimeout(this._flushTimer);
    if (this._unsub) { try { this._unsub(); } catch { /* egal */ } }
    this._unsub = null;
  }

  // ---------- Eigene Änderungen ----------

  /** Vom Repository nach jeder eigenen Änderung aufgerufen. */
  recordLocal(id, delta, meta = null) {
    if (!this.room) return;
    this.outbox.add(id, delta, meta);
    this._saveOutbox();
    this._emit();
    clearTimeout(this._flushTimer);
    this._flushTimer = setTimeout(() => this.flush().catch(() => {}), this.flushDelay);
    if (this._flushTimer && this._flushTimer.unref) this._flushTimer.unref();
  }

  flush() {
    if (this._flushing) return this._flushing;
    if (!this.room || this.status !== 'live') return Promise.resolve();
    this._flushing = (async () => {
      try {
        const t = await this._transport();
        let batch;
        while (this.room && (batch = this.outbox.take(this.newId))) {
          await this._saveOutbox();
          let rows;
          try {
            rows = await t.push(this.room.id, batch.op, batch.items);
          } catch (raw) {
            const err = asSyncError(raw);
            if (!err.invalid) throw err;
            // Vom Server als ungültig abgelehnt → verwerfen statt endlos zu wiederholen, Stand neu holen.
            this.outbox.confirm(batch.op);
            await this._saveOutbox();
            rows = await t.pull(this.room.id);
            await this._ingest(rows, { replaceAll: true });
            continue;
          }
          this.outbox.confirm(batch.op);
          await this._saveOutbox();
          await this._ingest(rows || [], { touched: batch.items.map((i) => i.id) });
          this.lastSync = Date.now();
          this._emit();
        }
      } catch (raw) {
        const err = asSyncError(raw);
        this._setStatus(err.permanent ? 'error' : 'offline', err.message);
        if (!err.permanent) this._scheduleRetry();
        throw err;
      } finally {
        this._flushing = null;
      }
    })();
    return this._flushing;
  }

  // ---------- Server-Stand übernehmen ----------

  async _ingest(rawRows, { replaceAll = false, touched = [] } = {}) {
    const changed = new Set(touched);
    if (replaceAll) this.rows.clear();
    for (const raw of rawRows || []) {
      const row = validRow(raw);
      if (!row) continue;
      const cur = this.rows.get(row.id);
      if (cur && cur.rev > row.rev) continue; // veraltete Meldung
      if (!row.meta && cur && cur.meta) row.meta = cur.meta;
      this.rows.set(row.id, row);
      changed.add(row.id);
    }
    if (replaceAll) for (const id of this.outbox.ids()) changed.add(id);
    if (!changed.size && !replaceAll) return;

    const entries = [];
    const basics = replaceAll ? {} : { ...this.repo.basics };
    const remove = [];
    for (const id of changed) {
      const row = this.rows.get(id);
      const counts = addCounts(row ? row.counts : zeroCounts(), this.outbox.outstanding(id, row));
      const basic = basicKeyOf(id);
      if (basic) { basics[basic] = counts.nonfoil; continue; }
      const meta = (row && row.meta) || this.outbox.metaOf(id) || entryMeta(this.repo.collection.get(id));
      const entry = buildEntry(id, counts, meta, Date.now());
      if (entry) entries.push(entry); else remove.push(id);
    }
    await this.repo.applyShared({ entries, remove, basics, replaceAll });
  }
}

export { basicRowId };

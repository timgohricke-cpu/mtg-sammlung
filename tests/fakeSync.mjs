// Test-Attrappe des Supabase-Servers: verhält sich wie supabase/setup.sql (Differenzen, rev, Vorgangs-IDs,
// Mitgliedschaft, Live-Meldungen an alle Abonnenten – auch an den Absender).
import { createHash, randomUUID } from 'node:crypto';

const norm = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hash = (c) => createHash('sha256').update(norm(c)).digest('hex');
const clamp = (n) => Math.min(9999, Math.max(0, n));

export class FakeSyncServer {
  constructor() { this.rooms = new Map(); this.subs = new Set(); this.calls = []; }

  roomByCode(code) { return [...this.rooms.values()].find((r) => r.hash === hash(code)) || null; }

  transport(name = 'client') {
    const server = this;
    const uid = randomUUID();
    const t = {
      uid, online: true, failAfterPush: false, subscriptions: 0,
      _check(fn) { server.calls.push(`${name}:${fn}`); if (!t.online) throw new Error('Failed to fetch'); },
      async ensureSession() { t._check('session'); return { access_token: 'x' }; },
      async createRoom(code, roomName, label) {
        t._check('create');
        if (norm(code).length < 16) throw Object.assign(new Error('invalid code'), { code: '22023' });
        const room = { id: randomUUID(), hash: hash(code), name: roomName, members: new Map([[uid, label]]), rows: new Map(), ops: new Set() };
        server.rooms.set(room.id, room);
        return { id: room.id, name: room.name, members: 1 };
      },
      async joinRoom(code, label) {
        t._check('join');
        const room = server.roomByCode(code);
        if (!room) { const e = new Error('room not found'); e.code = 'P0002'; throw e; }
        room.members.set(uid, label);
        return { id: room.id, name: room.name, members: room.members.size };
      },
      async leaveRoom(id) {
        t._check('leave');
        const room = server.rooms.get(id);
        if (!room) return;
        room.members.delete(uid);
        if (!room.members.size) server.rooms.delete(id);
      },
      async pull(id) {
        t._check('pull');
        const room = server.rooms.get(id);
        if (!room || !room.members.has(uid)) return [];
        return [...room.rows.values()].map((r) => ({ ...r }));
      },
      async push(id, op, items) {
        t._check('push');
        const room = server.rooms.get(id);
        if (!room || !room.members.has(uid)) { const e = new Error('not a member'); e.code = '42501'; throw e; }
        const isNew = !room.ops.has(op);
        room.ops.add(op);
        const out = [];
        for (const it of items) {
          let row = room.rows.get(it.id);
          if (isNew) {
            if (!row) row = { id: it.id, nonfoil: clamp(it.nonfoil || 0), foil: clamp(it.foil || 0), etched: clamp(it.etched || 0), meta: it.meta || null, rev: 1, last_op: op };
            else row = { ...row, nonfoil: clamp(row.nonfoil + (it.nonfoil || 0)), foil: clamp(row.foil + (it.foil || 0)), etched: clamp(row.etched + (it.etched || 0)), meta: it.meta || row.meta, rev: row.rev + 1, last_op: op };
            room.rows.set(it.id, row);
            server._broadcast(id, row);
          }
          if (row) out.push({ ...row });
        }
        if (t.failAfterPush) { t.failAfterPush = false; throw new Error('Failed to fetch'); }
        return out;
      },
      subscribe(id, onRow, onStatus) {
        t._check('subscribe');
        const sub = { id, onRow, onStatus, t };
        server.subs.add(sub);
        t.subscriptions++;
        setTimeout(() => onStatus('live'), 0);
        return () => { server.subs.delete(sub); };
      },
      /** Verbindung abreißen lassen (wie Funkloch). */
      drop() { t.online = false; for (const s of [...server.subs]) if (s.t === t) { server.subs.delete(s); s.onStatus('error'); } },
    };
    return t;
  }

  _broadcast(roomId, row) {
    for (const s of this.subs) if (s.id === roomId && s.t.online) { const copy = { ...row }; setTimeout(() => s.onRow(copy), 0); }
  }
}

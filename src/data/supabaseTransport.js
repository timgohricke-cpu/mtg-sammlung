// Verbindung zum Supabase-Projekt für die gemeinsame Live-Sammlung.
// Die Bibliothek (src/vendor/supabase.mjs) wird erst geladen, wenn die Funktion benutzt wird.
// Schnittstelle (auch von der Test-Attrappe erfüllt):
//   ensureSession(), createRoom(code, name, label), joinRoom(code, label), leaveRoom(roomId),
//   pull(roomId) → Zeilen, push(roomId, op, items) → Zeilen, subscribe(roomId, onRow, onStatus) → abmelden()
import { validServerConfig } from '../core/sync.js';

const ROW_FIELDS = 'id,nonfoil,foil,etched,meta,rev,last_op';
const PAGE = 1000;
const MAX_ROWS = 200000;

/** Server-Fehler in verständliches Deutsch übersetzen. */
export function syncErrorMessage(err) {
  const msg = String((err && (err.message || err.error_description || err.msg)) || err || '');
  const code = err && err.code;
  if (/anonymous sign-ins are disabled/i.test(msg)) return 'Im Supabase-Projekt ist die anonyme Anmeldung noch aus (Authentication → Sign In / Providers → „Allow anonymous sign-ins“).';
  if (code === 'P0002' || /room not found/i.test(msg)) return 'Zu diesem Code gibt es keine gemeinsame Sammlung (mehr).';
  if (/room full/i.test(msg)) return 'Diese gemeinsame Sammlung ist voll (höchstens 10 Geräte).';
  if (/too many rooms/i.test(msg)) return 'Dieses Gerät ist schon in 5 gemeinsamen Sammlungen.';
  if (/not a member/i.test(msg) || code === '42501') return 'Kein Zugriff mehr auf diese gemeinsame Sammlung.';
  if (code === 'PGRST202' || /Could not find the function/i.test(msg)) return 'Der Server ist noch nicht eingerichtet (setup.sql im Supabase SQL-Editor ausführen).';
  if (/Invalid API key|No API key/i.test(msg)) return 'Der Schlüssel des Supabase-Projekts stimmt nicht.';
  if (/Failed to fetch|NetworkError|network|timeout/i.test(msg)) return 'Keine Verbindung zum Server.';
  return msg ? `Server: ${msg.slice(0, 160)}` : 'Unbekannter Serverfehler';
}

export class SyncError extends Error {
  constructor(err) { super(syncErrorMessage(err)); this.name = 'SyncError'; this.cause = err; this.permanent = /P0002|42501|PGRST202/.test(String(err && err.code));
    /** Daten wurden vom Server abgelehnt (ungültig) – erneutes Senden hilft nie. */
    this.invalid = /^(22023|23514|22P02|22003)$/.test(String(err && err.code)); }
}

export async function createSupabaseTransport(cfg, { load = () => import('../vendor/supabase.mjs') } = {}) {
  const server = validServerConfig(cfg);
  if (!server) throw new Error('Ungültige Server-Adresse oder Schlüssel');
  const { createClient } = await load();
  const sb = createClient(server.url, server.key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'mtg-sammlung-sync' },
    realtime: { params: { eventsPerSecond: 20 } },
  });

  async function ensureSession() {
    const { data } = await sb.auth.getSession();
    let session = data && data.session;
    if (!session) {
      const res = await sb.auth.signInAnonymously();
      if (res.error) throw new SyncError(res.error);
      session = res.data.session;
    }
    if (session && sb.realtime && sb.realtime.setAuth) await sb.realtime.setAuth(session.access_token);
    return session;
  }

  async function rpc(fn, args) {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw new SyncError(error);
    return data;
  }

  return {
    ensureSession,
    createRoom: (code, name, label) => rpc('mtg_create_room', { p_code: code, p_name: name, p_label: label || '' }),
    joinRoom: (code, label) => rpc('mtg_join_room', { p_code: code, p_label: label || '' }),
    leaveRoom: (room) => rpc('mtg_leave_room', { p_room: room }),
    push: (room, op, items) => rpc('mtg_push', { p_room: room, p_op: op, p_items: items }),
    async pull(room) {
      const rows = [];
      for (let from = 0; from < MAX_ROWS; from += PAGE) {
        const { data, error } = await sb.from('shared_cards').select(ROW_FIELDS).eq('room', room).order('id').range(from, from + PAGE - 1);
        if (error) throw new SyncError(error);
        rows.push(...(data || []));
        if (!data || data.length < PAGE) break;
      }
      return rows;
    },
    subscribe(room, onRow, onStatus) {
      const channel = sb.channel(`room-${room}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'shared_cards', filter: `room=eq.${room}` }, (p) => { if (p && p.new) onRow(p.new); })
        .subscribe((status) => onStatus(status === 'SUBSCRIBED' ? 'live' : (status === 'CLOSED' ? 'closed' : 'error')));
      return () => { sb.removeChannel(channel).catch(() => {}); };
    },
  };
}

// Dauerlink #/verbinden/<CODE>[/<server>/<schlüssel>]: öffnet die gemeinsame Sammlung.
// Schon verbunden → direkt zu den Sets. In einer anderen → fragen, ob gewechselt werden soll.
import { openJoinDialog } from '../components/syncPanel.js';
import { serverFromInvite, normalizeRoomCode } from '../../core/sync.js';

export function mount(container, ctx, params) {
  const code = String(params.code || '');
  const server = serverFromInvite(params.ref, params.key);
  setTimeout(async () => {
    const sync = ctx.sync;
    if (!sync) { ctx.navigate('#/settings'); return; }
    if (sync.active && sync.room.code === normalizeRoomCode(code)) {
      ctx.win.history.replaceState(null, '', '#/sets');
      ctx.navigate('#/sets');
      ctx.toast(`Schon verbunden mit „${sync.room.name}“ ✓`);
      sync.reconnect();
      return;
    }
    ctx.win.history.replaceState(null, '', '#/settings');
    ctx.navigate('#/settings');
    if (sync.active) {
      const ok = await ctx.confirm({ title: 'Sammlung wechseln?', text: `Du bist gerade in „${sync.room.name}“. Zum Wechseln wird sie auf diesem Handy verlassen (die Karten bleiben hier, die anderen behalten sie).`, confirmLabel: 'Wechseln' });
      if (!ok) return;
      await sync.leave();
    }
    const cur = sync.serverConfig();
    if (server && (!cur || cur.url !== server.url || cur.key !== server.key)) {
      const isDefault = sync.defaultServer && sync.defaultServer.url === server.url && sync.defaultServer.key === server.key;
      await sync.setServer(isDefault ? null : server);
    }
    openJoinDialog(ctx, code);
  }, 0);
  return null;
}

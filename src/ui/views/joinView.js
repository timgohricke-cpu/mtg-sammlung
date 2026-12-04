// Einladungslink #/verbinden/<CODE>: öffnet die Einstellungen und direkt den Beitreten-Dialog.
import { openJoinDialog } from '../components/syncPanel.js';
import { serverFromInvite } from '../../core/sync.js';

export function mount(container, ctx, params) {
  const code = String(params.code || '');
  const server = serverFromInvite(params.ref, params.key);
  setTimeout(async () => {
    ctx.win.history.replaceState(null, '', '#/settings');
    ctx.navigate('#/settings');
    if (!ctx.sync) return;
    if (ctx.sync.active) { ctx.toast('Du bist schon in einer gemeinsamen Sammlung – zum Wechseln erst verlassen.', { duration: 6000 }); return; }
    const cur = ctx.sync.serverConfig();
    if (server && (!cur || cur.url !== server.url || cur.key !== server.key)) {
      const isDefault = ctx.sync.defaultServer && ctx.sync.defaultServer.url === server.url && ctx.sync.defaultServer.key === server.key;
      await ctx.sync.setServer(isDefault ? null : server);
    }
    openJoinDialog(ctx, code);
  }, 0);
  return null;
}

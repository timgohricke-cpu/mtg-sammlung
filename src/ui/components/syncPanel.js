// Einstellungen → "Gemeinsame Sammlung (live)": erstellen, mit Code beitreten, einladen, verlassen.
import { h, fill, append } from '../dom.js';
import { openOverlay } from './overlay.js';
import { formatRoomCode, inviteLink, normalizeRoomCode } from '../../core/sync.js';

const STATUS_TEXT = {
  off: '⚪ Nicht verbunden',
  connecting: '🟡 Verbinde…',
  live: '🟢 Live verbunden',
  offline: '🟠 Offline – Änderungen werden später übertragen',
  error: '🔴 Fehler',
};

export function syncStatusText(state) {
  if (!state || !state.room) return STATUS_TEXT.off;
  let t = STATUS_TEXT[state.status] || state.status;
  if (state.pending && state.status !== 'live') t += ` (${state.pending} warten)`;
  return t;
}

/** Abschnitt für die Einstellungen. Gibt { el, destroy } zurück. */
export function syncSection(ctx) {
  const { repo, toast } = ctx;
  const sync = ctx.sync;
  const el = h('section', { class: 'card-section sync-section', id: 'gemeinsam' });
  if (!sync) return { el, destroy() {} };
  const body = h('div');
  el.append(h('h2', { text: 'Gemeinsame Sammlung (live)' }),
    h('p', { class: 'muted small', text: 'Verbindet eure Handys zu EINER Sammlung: Trägt einer eine Karte ein, sieht der andere sie sofort. Decks, Ausgaben und Booster-Verlauf bleiben pro Handy.' }),
    body);

  const name = h('input', { class: 'input', type: 'text', maxlength: '30', placeholder: 'z. B. Tim', 'aria-label': 'Dein Name (für die anderen sichtbar)', autocomplete: 'off' });
  repo.getProfile().then((p) => { name.value = p.name || ''; });
  name.addEventListener('change', async () => { const p = await repo.setProfileName(name.value); name.value = p.name; });

  async function busy(btn, fn) {
    btn.disabled = true;
    try { await fn(); render(); } catch (err) { toast(err.message || String(err), { type: 'error', duration: 7000 }); btn.disabled = false; }
  }

  function serverForm() {
    const url = h('input', { class: 'input', type: 'url', placeholder: 'https://xxxx.supabase.co', 'aria-label': 'Supabase Projekt-URL', autocomplete: 'off', spellcheck: 'false' });
    const key = h('input', { class: 'input', type: 'text', placeholder: 'sb_publishable_… oder eyJ…', 'aria-label': 'Supabase anon/publishable Schlüssel', autocomplete: 'off', spellcheck: 'false' });
    const save = h('button', { class: 'btn btn-primary', type: 'button', text: 'Server speichern' });
    save.addEventListener('click', () => busy(save, async () => { await sync.setServer({ url: url.value, key: key.value }); toast('Server gespeichert'); }));
    return h('details', { class: 'sync-server', open: !sync.hasServer },
      h('summary', { text: sync.hasServer ? 'Eigener Server (optional)' : 'Server einrichten (einmalig)' }),
      h('p', { class: 'muted small', text: 'Supabase-Projekt → Project Settings → API: „Project URL“ und den „anon“ bzw. „publishable“ Schlüssel eintragen. Niemals den „service_role“/„secret“ Schlüssel!' }),
      h('label', { class: 'field' }, h('span', { text: 'Projekt-URL' }), url),
      h('label', { class: 'field' }, h('span', { text: 'Schlüssel' }), key),
      h('div', { class: 'row wrap' }, save,
        sync.customServer ? h('button', { class: 'btn', type: 'button', text: 'Zurücksetzen', on: { click: (e) => busy(e.currentTarget, () => sync.setServer(null)) } }) : null));
  }

  async function render() {
    const st = sync.state();
    if (!st.room) {
      const create = h('button', { class: 'btn btn-primary', type: 'button', text: '➕ Gemeinsame Sammlung erstellen' });
      create.addEventListener('click', () => busy(create, async () => {
        await repo.setProfileName(name.value);
        const room = await askText(ctx, { title: 'Gemeinsame Sammlung erstellen', label: 'Name der Sammlung', value: name.value.trim() ? `${name.value.trim()}s Sammlung` : 'Unsere Sammlung', confirm: 'Erstellen',
          text: 'Deine eingetragenen Karten kommen in die gemeinsame Sammlung. Danach schickst du den Einladungslink an die andere Person.' });
        if (room === null) return;
        await sync.create(room);
        toast('Gemeinsame Sammlung erstellt – jetzt einladen!');
        openInvite(ctx);
      }));
      const join = h('button', { class: 'btn', type: 'button', text: '🔑 Mit Code beitreten' });
      join.addEventListener('click', () => busy(join, async () => {
        await repo.setProfileName(name.value);
        await openJoinDialog(ctx);
      }));
      const backup = await sync.backupInfo();
      const restore = backup ? h('button', { class: 'btn btn-small', type: 'button', text: `Frühere eigene Sammlung wiederherstellen (${backup.entries} Einträge)` }) : null;
      if (restore) restore.addEventListener('click', () => busy(restore, async () => {
        const ok = await ctx.confirm({ title: 'Wiederherstellen?', text: 'Die aktuelle Sammlung auf diesem Handy wird durch deine Sammlung von vor dem Beitreten ersetzt.', confirmLabel: 'Wiederherstellen' });
        if (ok && await sync.restoreBackup()) toast('Frühere Sammlung wiederhergestellt');
      }));
      fill(body,
        h('label', { class: 'field' }, h('span', { text: 'Dein Name' }), name),
        sync.hasServer ? h('div', { class: 'row wrap' }, create, join) : h('p', { class: 'error small', text: 'Zuerst einmalig den Server eintragen (unten).' }),
        restore,
        serverForm());
      return;
    }
    const status = h('p', { class: ['sync-status', `sync-${st.status}`], role: 'status', text: syncStatusText(st) });
    const info = h('p', { class: 'muted small', text: `${st.room.members || 1} ${st.room.members === 1 ? 'Gerät' : 'Geräte'} verbunden${st.lastSync ? ` · zuletzt abgeglichen ${new Date(st.lastSync).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}` : ''}` });
    const now = h('button', { class: 'btn', type: 'button', text: '🔄 Jetzt abgleichen' });
    now.addEventListener('click', () => busy(now, async () => { await sync.connect(); if (sync.status === 'live') toast('Abgeglichen'); else throw new Error(sync.error || 'Keine Verbindung'); }));
    const leave = h('button', { class: 'btn btn-danger', type: 'button', text: 'Verlassen' });
    leave.addEventListener('click', () => busy(leave, async () => {
      const ok = await ctx.confirm({ title: 'Gemeinsame Sammlung verlassen?', text: 'Die Karten bleiben auf diesem Handy als deine eigene Sammlung. Änderungen werden nicht mehr geteilt. Die anderen behalten die gemeinsame Sammlung.', confirmLabel: 'Verlassen', danger: true });
      if (!ok) return;
      await sync.leave();
      toast('Verlassen – die Karten bleiben auf diesem Handy.');
    }));
    fill(body,
      h('div', { class: 'sync-room' }, h('strong', { text: `👥 ${st.room.name}` }), status, info,
        st.error && st.status !== 'live' ? h('p', { class: 'error small', text: st.error } ) : null),
      permalinkBox(ctx),
      h('div', { class: 'row wrap' }, now, leave),
      h('label', { class: 'field' }, h('span', { text: 'Dein Name' }), name));
  }

  const off = ctx.bus.on('sync', () => { if (!el.contains(el.ownerDocument.activeElement) || el.ownerDocument.activeElement === el.ownerDocument.body) render(); else renderStatusOnly(); });
  function renderStatusOnly() {
    const s = el.querySelector('.sync-status');
    if (s) { const st = sync.state(); s.textContent = syncStatusText(st); s.className = `sync-status sync-${st.status}`; }
  }
  render();
  return { el, destroy: () => { if (typeof off === 'function') off(); } };
}

/** Kleiner Texteingabe-Dialog. Ergebnis: Text oder null (abgebrochen). */
function askText(ctx, { title, label, value = '', text = '', confirm = 'OK' }) {
  return new Promise((resolve) => {
    openOverlay({
      kind: 'dialog', label: title,
      onClose: (r) => resolve(typeof r === 'string' ? r : null),
      build(panel, api) {
        const input = h('input', { class: 'input', type: 'text', maxlength: '40', value, 'aria-label': label });
        const ok = h('button', { class: 'btn btn-primary', type: 'button', text: confirm, on: { click: () => api.close(input.value.trim() || 'Gemeinsame Sammlung') } });
        append(panel, [h('h2', { class: 'dialog-title', text: title }), text ? h('p', { class: 'muted small', text }) : null,
          h('label', { class: 'field' }, h('span', { text: label }), input),
          h('div', { class: 'row end' }, h('button', { class: 'btn', type: 'button', text: 'Abbrechen', on: { click: () => api.close(null) } }), ok)]);
        setTimeout(() => input.focus(), 30);
      },
    });
  });
}

/** Dauerlink der gemeinsamen Sammlung (gleich für alle, ändert sich nie). */
export function permalinkOf(ctx) {
  const room = ctx.sync && ctx.sync.room;
  if (!room) return null;
  const win = ctx.win || globalThis.window;
  return inviteLink(win.location.href, room.code, ctx.sync.serverConfig());
}

async function shareLink(ctx, text, link) {
  const win = ctx.win || globalThis.window;
  try {
    if (win.navigator.share) { await win.navigator.share({ title: 'MTG Sammlung', text, url: link }); return; }
    await win.navigator.clipboard.writeText(link);
    ctx.toast('Link kopiert – z. B. in WhatsApp einfügen oder als Lesezeichen speichern');
  } catch (err) { if (!err || err.name !== 'AbortError') ctx.toast('Teilen nicht möglich – bitte den Link oben markieren und kopieren', { type: 'error' }); }
}

/** Kasten mit dem Dauerlink: anzeigen, kopieren, teilen. */
export function permalinkBox(ctx) {
  const link = permalinkOf(ctx);
  if (!link) return null;
  const room = ctx.sync.room;
  const field = h('input', { class: 'input permalink', type: 'text', readonly: true, value: link, 'aria-label': 'Dauerlink', spellcheck: 'false' });
  field.addEventListener('focus', () => field.select());
  const win = ctx.win || globalThis.window;
  const copy = h('button', { class: 'btn', type: 'button', text: '📋 Kopieren' });
  copy.addEventListener('click', async () => {
    try { await win.navigator.clipboard.writeText(link); ctx.toast('Dauerlink kopiert'); } catch { field.focus(); field.select(); ctx.toast('Bitte den markierten Link kopieren'); }
  });
  const share = h('button', { class: 'btn btn-primary', type: 'button', text: '📤 Teilen', on: { click: () => shareLink(ctx, `Unsere MTG-Sammlung „${room.name}“ (immer aktuell):`, link) } });
  return h('div', { class: 'permalink-box' },
    h('strong', { text: '🔗 Dauerlink' }),
    h('p', { class: 'muted small', text: 'Mit diesem Link kommt ihr jederzeit in eure gemeinsame Sammlung – auch auf einem neuen Handy oder nach dem Löschen der App. Am besten als Lesezeichen oder in eurem WhatsApp-Chat speichern. Wer den Link hat, kann mitsammeln.' }),
    field,
    h('div', { class: 'row wrap' }, share, copy));
}

/** Einladung: Link teilen (z. B. WhatsApp) oder Code abtippen lassen. */
export function openInvite(ctx) {
  const room = ctx.sync && ctx.sync.room;
  if (!room) return null;
  const win = ctx.win || globalThis.window;
  const link = inviteLink(win.location.href, room.code, ctx.sync.serverConfig());
  return openOverlay({
    kind: 'dialog', label: 'Einladen',
    build(panel, api) {
      const share = h('button', { class: 'btn btn-primary', type: 'button', text: '📤 Link teilen', on: { click: () => shareLink(ctx, `Tritt unserer MTG-Sammlung „${room.name}“ bei:`, link) } });
      panel.append(h('h2', { class: 'dialog-title', text: `Einladen in „${room.name}“` }),
        h('p', { class: 'muted small', text: 'Schick den Link an die Person (z. B. per WhatsApp). Wer den Link oder Code hat, kann die Sammlung sehen und bearbeiten – also nur an Leute schicken, denen du vertraust.' }),
        h('p', { class: 'room-code', 'aria-label': 'Code', text: formatRoomCode(room.code) }),
        h('div', { class: 'row end' }, h('button', { class: 'btn', type: 'button', text: 'Schließen', on: { click: () => api.close() } }), share));
    },
  });
}

/** Beitreten: Code eingeben (oder aus Einladungslink) und wählen, was mit den eigenen Karten passiert. */
export function openJoinDialog(ctx, presetCode = '') {
  const { sync, repo, toast } = ctx;
  return new Promise((resolve) => {
    openOverlay({
      kind: 'dialog', label: 'Der gemeinsamen Sammlung beitreten',
      onClose: (r) => resolve(r || null),
      build(panel, api) {
        const code = h('input', { class: 'input room-input', type: 'text', maxlength: '24', value: presetCode, placeholder: 'ABCD-EFGH-JKLM-NPQR', 'aria-label': 'Code', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
        const name = h('input', { class: 'input', type: 'text', maxlength: '30', placeholder: 'z. B. Feli (freiwillig)', 'aria-label': 'Dein Name', value: (repo.profile && repo.profile.name) || '' });
        const own = repo.collection.size + Object.keys(repo.basics).length;
        const add = h('input', { type: 'radio', name: 'join-mode', value: 'add', checked: true });
        const replace = h('input', { type: 'radio', name: 'join-mode', value: 'replace' });
        const error = h('p', { class: 'error small', role: 'alert' });
        const go = h('button', { class: 'btn btn-primary', type: 'button', text: 'Beitreten' });
        go.addEventListener('click', async () => {
          error.textContent = '';
          if (!normalizeRoomCode(code.value)) { error.textContent = 'Der Code hat 16 Zeichen, z. B. ABCD-EFGH-JKLM-NPQR.'; code.focus(); return; }
          go.disabled = true; go.textContent = 'Verbinde…';
          try {
            await repo.setProfileName(name.value);
            const room = await sync.join(code.value, { mode: replace.checked ? 'replace' : 'add' });
            toast(`Verbunden mit „${room.name}“ – ab jetzt live!`);
            api.close(room);
            if (ctx.navigate) ctx.navigate('#/sets');
          } catch (err) {
            error.textContent = err.message || String(err);
            go.disabled = false; go.textContent = 'Beitreten';
          }
        });
        append(panel, [h('h2', { class: 'dialog-title', text: 'Der gemeinsamen Sammlung beitreten' }),
          h('label', { class: 'field' }, h('span', { text: 'Code' }), code),
          h('label', { class: 'field' }, h('span', { text: 'Dein Name' }), name),
          own ? h('fieldset', { class: 'field' }, h('legend', { text: `Deine ${own} bisherigen Einträge auf diesem Handy:` }),
            h('label', { class: 'radio' }, add, h('span', { text: 'Dazuzählen (eure Karten zusammen)' })),
            h('label', { class: 'radio' }, replace, h('span', { text: 'Nicht übernehmen – nur die gemeinsame Sammlung zeigen (deine wird gesichert)' }))) : null,
          error,
          h('div', { class: 'row end' }, h('button', { class: 'btn', type: 'button', text: 'Abbrechen', on: { click: () => api.close(null) } }), go)]);
        setTimeout(() => (presetCode ? go : code).focus(), 30);
      },
    });
  });
}

// Lädt das Kartenpaket (alle Sets) beim ersten Start automatisch – mit Fortschrittsleiste und Abbrechen.
// Im Mobilfunknetz oder mit Datensparmodus wird vorher gefragt.
import { h, fill } from '../dom.js';
import { progressBar } from './overlay.js';

let running = null;

/** Geschätzte Download-Größe: GitHub Pages überträgt JSON komprimiert (etwa ein Viertel). */
export function downloadEstimateMB(manifest) {
  return Math.max(1, Math.round((manifest.totalBytes || 0) * 0.25 / 1048576));
}

export function startPackageDownload(ctx) {
  if (running) return running;
  const { repo, toast } = ctx;
  const abort = new AbortController();
  const text = h('span', { text: 'Lade alle Karten…' });
  const hint = h('span', { class: 'pkg-hint', text: 'Du kannst schon loslegen – fertige Sets (deine zuerst) sind sofort nutzbar.' });
  const barHost = h('div');
  const cancel = h('button', { class: 'btn btn-small', type: 'button', text: 'Abbrechen', on: { click: () => abort.abort() } });
  const banner = h('div', { class: 'pkg-banner', role: 'status', 'aria-live': 'polite' }, h('div', { class: 'pkg-text' }, text, hint, barHost), cancel);
  document.body.append(banner);
  running = repo.installPackage({
    signal: abort.signal,
    onProgress: ({ text: t, done, total }) => { text.textContent = t; fill(barHost, total ? progressBar((done / total) * 100, 'Kartenpaket') : null); },
  }).then((r) => {
    if (!r.available) toast('Kein Kartenpaket verfügbar – Sets werden einzeln von Scryfall geladen.');
    else if (abort.signal.aborted) toast('Download abgebrochen – beim nächsten Start geht es weiter.');
    else toast(r.failed.length ? `Fertig, ${r.failed.length} Sets fehlgeschlagen` : `Alle Karten sind da (${r.sets} Sets aktualisiert).`, { type: r.failed.length ? 'error' : 'info' });
    ctx.navigate(globalThis.location ? globalThis.location.hash || '#/sets' : '#/sets');
    return r;
  }).catch((err) => {
    toast(err.message || 'Kartenpaket konnte nicht geladen werden', { type: 'error' });
    return { available: false, error: err };
  }).finally(() => { banner.remove(); running = null; });
  return running;
}

/** Beim ersten Start: Paket automatisch laden (im WLAN), sonst nachfragen. */
export async function maybeAutoInstall(ctx, nav = globalThis.navigator) {
  const { repo } = ctx;
  const info = await repo.packageInfo();
  if (info && info.complete) return 'installed';
  const m = await repo.packageManifest();
  if (!m) return 'unavailable';
  const conn = nav && nav.connection;
  const metered = !!(conn && (conn.saveData || conn.type === 'cellular'));
  if (info && !metered) { startPackageDownload(ctx); return 'resumed'; } // abgebrochenen Download fortsetzen
  if (metered) {
    const ok = await ctx.confirm({
      title: 'Alle Karten laden?',
      text: `Für alle Sets werden etwa ${downloadEstimateMB(m)} MB geladen (deutsche Karten, Englisch nur wenn es keine deutsche Version gibt). Du bist gerade im Mobilfunknetz – lieber später im WLAN?`,
      confirmLabel: 'Jetzt laden', cancelLabel: 'Später',
    });
    if (!ok) return 'postponed';
  }
  startPackageDownload(ctx);
  return 'started';
}

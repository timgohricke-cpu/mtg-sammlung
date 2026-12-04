// Einstiegspunkt: Sicherheitsprüfungen, Speicher öffnen, App starten, Service Worker registrieren.
import { isFramed } from './core/security.js';
import { openStorage } from './data/storage.js';
import { createScryfallClient } from './data/scryfall.js';
import { Repository } from './data/repository.js';
import { createPackageClient } from './data/package.js';
import { maybeAutoInstall } from './ui/components/packageLoader.js';
import { createApp } from './ui/app.js';
import { toast } from './ui/components/overlay.js';
import { createInstaller } from './ui/install.js';
import { SyncService } from './data/sync.js';

// Früh anlegen, damit das Installationsangebot des Browsers nicht verpasst wird.
const installer = createInstaller(window);

async function boot() {
  const root = document.getElementById('app');

  // Clickjacking-Schutz: In fremden Frames nicht starten.
  if (isFramed(window)) {
    root.textContent = 'Diese App kann aus Sicherheitsgründen nicht in einem fremden Rahmen angezeigt werden.';
    return;
  }

  const { adapter, persistent } = await openStorage();
  const repo = await new Repository({ storage: adapter, api: createScryfallClient(), pkg: createPackageClient() }).init();
  const sync = await new SyncService({ repo, win: window }).init();
  const app = createApp({ root, repo, installer, sync });

  // Wöchentliches Update im Hintergrund (Sets, Bannlisten, Legalitäten, Bilder), wenn online.
  setTimeout(async () => {
    if (!navigator.onLine) return;
    // Erster Start: alle Karten aus dem Kartenpaket laden (im WLAN automatisch, sonst mit Nachfrage).
    const first = await maybeAutoInstall(app.ctx).catch(() => 'error');
    if (first === 'started' || first === 'resumed' || first === 'postponed') return;
    repo.runWeeklyUpdate().then((r) => {
      if (r && !r.skipped && (r.newSets.length || r.refreshed)) toast(`Wochen-Update: ${r.newSets.length} neue Sets, ${r.refreshed} Sets aktualisiert, Bannlisten geladen.`);
    }).catch((err) => console.warn('Wochen-Update fehlgeschlagen', err));
  }, 4000);

  if (!persistent) toast('Privater Modus: Deine Sammlung wird beim Schließen nicht gespeichert.', { type: 'error', duration: 8000 });
  window.addEventListener('offline', () => toast('Offline – bereits geladene Sets funktionieren weiter.'));
  window.addEventListener('online', () => toast('Wieder online.'));

  registerServiceWorker();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const offerUpdate = (worker) => {
    if (!worker || !navigator.serviceWorker.controller) return;
    toast('Neue Version verfügbar', {
      duration: 0,
      action: { label: 'Aktualisieren', fn: () => worker.postMessage({ type: 'SKIP_WAITING' }) },
    });
  };
  navigator.serviceWorker.register('./sw.js', { scope: './' }).then((reg) => {
    // Update wurde schon bei einem früheren Besuch heruntergeladen und wartet → sofort anbieten.
    if (reg.waiting) offerUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => { if (worker.state === 'installed') offerUpdate(worker); });
    });
    // Installierte Apps bleiben lange offen: regelmäßig nach Updates schauen.
    setInterval(() => reg.update().catch(() => {}), 6 * 3600 * 1000);
  }).catch((err) => console.warn('Service Worker nicht registriert', err));

  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
}

boot().catch((err) => {
  console.error(err);
  const root = document.getElementById('app');
  if (root) root.textContent = 'Die App konnte nicht gestartet werden. Bitte Seite neu laden.';
});

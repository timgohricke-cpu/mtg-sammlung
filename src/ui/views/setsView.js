// Sets-Modus: alle Papier-Sets als Binder-Rücken. Die Sets mit den meisten gesammelten Karten stehen oben,
// jedes Set hat einen Balken mit "x von y". Dazu Massen-Download und Installationsknopf.
import { h, fill, clear, formatEuro } from '../dom.js';
import { progressBar } from '../components/overlay.js';
import { installBanner } from '../components/installBanner.js';
import { startPackageDownload } from '../components/packageLoader.js';
import { basicsPanel } from '../components/basicsPanel.js';
import { centsToEuro } from '../../core/expenses.js';
import { sanitizeSearch, safeImageUrl } from '../../core/security.js';
import { SET_TYPE_LABEL } from '../../config.js';
import { syncStatusText, openInvite } from '../components/syncPanel.js';

export function mount(container, ctx) {
  const { repo, bus, toast } = ctx;
  ctx.setTitle('Sets');
  container.classList.add('binder-page');
  let query = '';
  let onlyLoaded = false;
  let abort = null;

  const search = h('input', { class: 'input search', type: 'search', placeholder: 'Set suchen (Name oder Code)…', 'aria-label': 'Set suchen', maxlength: '80', autocomplete: 'off' });
  const loadedToggle = h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', text: 'Nur geladene' });
  const dlBtn = h('button', { class: 'btn btn-primary', type: 'button', text: 'Alle Sets herunterladen' });
  const dlStatus = h('div', { class: 'dl-status', 'aria-live': 'polite' });
  const summary = h('p', { class: 'muted summary' });
  const overview = h('section', { class: 'overview', 'aria-label': 'Sammlungsübersicht' });
  let value = null;
  let overall = null;
  let spent = null;
  const list = h('div', { class: 'set-list', role: 'list' });

  container.append(
    overview,
    installBanner(ctx),
    basicsPanel(ctx),
    h('div', { class: 'toolbar' }, search, h('div', { class: 'row' }, loadedToggle, dlBtn)),
    dlStatus, summary, list);

  search.addEventListener('input', () => { query = sanitizeSearch(search.value).toLowerCase(); render(); });
  loadedToggle.addEventListener('click', () => {
    onlyLoaded = !onlyLoaded;
    loadedToggle.classList.toggle('active', onlyLoaded);
    loadedToggle.setAttribute('aria-pressed', String(onlyLoaded));
    render();
  });

  dlBtn.addEventListener('click', async () => {
    if (abort) { abort.abort(); return; }
    const missing = repo.visibleSets().filter((s) => !repo.isSetLoaded(s.code)).length;
    const manifest = await repo.packageManifest();
    if (manifest) { startPackageDownload(ctx); return; }
    if (missing === 0) { toast('Alle sichtbaren Sets sind schon geladen.'); return; }
    const ok = await ctx.confirm({
      title: 'Alle Sets herunterladen?',
      text: `${missing} Sets werden nacheinander von Scryfall geladen. Das dauert länger und braucht viel Datenvolumen – WLAN empfohlen. Du kannst jederzeit abbrechen.`,
      confirmLabel: 'Herunterladen',
    });
    if (!ok) return;
    abort = new AbortController();
    dlBtn.textContent = 'Abbrechen';
    try {
      const res = await repo.downloadAllSets({
        signal: abort.signal,
        onProgress: ({ done, total, current }) => {
          fill(dlStatus, h('span', { text: `${done}/${total}: ${current.name}` }), progressBar((done / total) * 100, 'Download-Fortschritt'));
          if (done % 5 === 0 || done === total) render();
        },
      });
      toast(res.failed.length ? `Fertig, ${res.failed.length} Sets fehlgeschlagen` : 'Alle Sets geladen', { type: res.failed.length ? 'error' : 'info' });
    } finally {
      abort = null;
      dlBtn.textContent = 'Alle Sets herunterladen';
      fill(dlStatus);
      render();
    }
  });

  function row({ set, progress }) {
    const meta = `${set.code.toUpperCase()} · ${set.released || 'ohne Datum'} · ${SET_TYPE_LABEL[set.type] || set.type}`;
    const icon = safeImageUrl(set.icon);
    const spine = h('a', { class: ['set-row', 'binder-spine', !progress.estimated && 'loaded', progress.owned > 0 && 'has-cards'], href: `#/set/${set.code}`, role: 'listitem' },
      icon ? h('img', { class: 'set-icon', src: icon, alt: '', width: '34', height: '34', loading: 'lazy', referrerpolicy: 'no-referrer' }) : h('span', { class: 'set-icon' }),
      h('div', { class: 'set-main' },
        h('span', { class: 'set-name', text: set.name }),
        h('span', { class: 'set-meta', text: meta }),
        progressBar(progress.percent, `${set.name}: ${progress.owned} von ${progress.total}`),
        h('span', { class: 'set-count' },
          h('span', { text: `${progress.owned} von ${progress.total}${progress.estimated ? ' · noch nicht geladen' : ` · ${progress.percent} %`}` }),
          value ? h('strong', { class: 'set-value', text: formatEuro(value.bySet.get(set.code) || 0) }) : null)));
    return spine;
  }

  function render() {
    const all = repo.setsByProgress();
    const rows = all.filter(({ set }) =>
      (!onlyLoaded || repo.isSetLoaded(set.code)) &&
      (!query || set.name.toLowerCase().includes(query) || set.code.includes(query)));
    const loaded = all.filter(({ set }) => repo.isSetLoaded(set.code)).length;
    const v = repo.view();
    summary.textContent = `${all.length} Sets · ${loaded} geladen · ${v.uniqueIdentities()} verschiedene Karten · ${v.totalCopies()} Exemplare${repo.linked.length && repo.settings.showLinked !== false ? ' (gemeinsam)' : ''}`;
    renderRows(rows);
    if (rows.length === 0) list.append(h('p', { class: 'empty', text: repo.sets.length ? 'Kein Set gefunden.' : 'Noch keine Sets geladen.' }));
  }

  // Bei ~1000 Sets nur sichtbare Zeilen bauen: erst ein Stapel, weitere beim Scrollen.
  const BATCH = 60;
  let pending = [];
  let observer = null;
  const sentinel = h('div', { class: 'list-sentinel', 'aria-hidden': 'true' });
  function renderMore() {
    const frag = document.createDocumentFragment();
    for (const r of pending.splice(0, BATCH)) frag.append(row(r));
    sentinel.before(frag);
    if (!pending.length) { sentinel.remove(); if (observer) observer.disconnect(); }
  }
  function renderRows(rows) {
    pending = rows.slice();
    clear(list);
    list.append(sentinel);
    const IO = globalThis.IntersectionObserver;
    if (!IO) { while (pending.length) renderMore(); return; }
    if (!observer) observer = new IO((es) => { if (es.some((e) => e.isIntersecting)) renderMore(); }, { rootMargin: '1200px 0px' });
    renderMore();
    if (pending.length) observer.observe(sentinel);
  }

  function renderOverview() {
    const shared = (repo.linked.length && repo.settings.showLinked !== false) || (ctx.sync && ctx.sync.active);
    const live = ctx.sync && ctx.sync.active ? ctx.sync.state() : null;
    fill(overview,
      live ? h('div', { class: 'sync-line' },
        h('a', { class: ['sync-pill', `sync-${live.status}`], href: '#/settings', title: 'Gemeinsame Sammlung' },
          h('span', { text: `👥 ${live.room.name}` }), h('span', { class: 'muted', text: ` · ${syncStatusText(live)}` })),
        h('button', { class: 'btn btn-small', type: 'button', text: '🔗 Link', 'aria-label': 'Dauerlink teilen', on: { click: () => openInvite(ctx) } })) : null,
      h('div', { class: 'overview-head' },
        h('span', { class: 'muted', text: shared ? 'Wert der gemeinsamen Sammlung' : 'Wert meiner Sammlung' }),
        h('strong', { class: 'overview-value', text: value ? formatEuro(value.total) : '…' })),
      overall ? progressBar(overall.percent, `Alle Magic-Karten: ${overall.owned} von ${overall.total}`) : null,
      h('p', { class: 'overview-count' },
        overall ? h('span', { text: `${overall.owned.toLocaleString('de-DE')} von ${overall.total.toLocaleString('de-DE')} Magic-Karten · ${String(overall.percent).replace('.', ',')} %` }) : h('span', { class: 'muted', text: 'Karten werden gezählt…' })),
      h('a', { class: 'overview-spent', href: '#/ausgaben' },
        h('span', { text: 'Ausgegeben: ' }), h('strong', { text: spent ? formatEuro(centsToEuro(spent.total)) : '…' }),
        spent && value ? h('span', { class: value.total - centsToEuro(spent.total) >= 0 ? 'pos' : 'neg', text: ` · Bilanz ${value.total - centsToEuro(spent.total) >= 0 ? '+' : '−'}${formatEuro(Math.abs(value.total - centsToEuro(spent.total)))}` }) : null,
        h('span', { class: 'muted', text: ' ›' })),
      value && value.unpriced ? h('p', { class: 'muted small', text: `${value.unpriced} Exemplare ohne Preis nicht mitgerechnet · Preise: Scryfall (Cardmarket), täglich aktualisiert` }) : h('p', { class: 'muted small', text: 'Preise: Scryfall (Cardmarket), täglich aktualisiert' }));
  }

  let refreshing = null;
  // Mehrere Änderungen kurz hintereinander (z. B. Live-Sammlung, Import) → nur einmal neu zeichnen.
  let again = false;
  async function refreshNumbers() {
    if (refreshing) { again = true; return refreshing; }
    refreshing = (async () => {
      do {
        again = false;
        try { [value, overall, spent] = await Promise.all([repo.collectionValue(), repo.overallProgress(), repo.expenseSummary()]); } catch { /* ohne Daten */ }
      } while (again);
      renderOverview();
      render();
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  renderOverview();
  render();
  refreshNumbers();
  repo.refreshSets().then(render).catch((err) => toast(err.message || 'Sets konnten nicht geladen werden', { type: 'error' }));
  const offs = [bus.on('collection', refreshNumbers), bus.on('settings', refreshNumbers), bus.on('sets', render), bus.on('weekly-update', refreshNumbers), bus.on('package', refreshNumbers), bus.on('expenses', refreshNumbers), bus.on('sync', renderOverview)];
  return () => { offs.forEach((f) => f()); if (abort) abort.abort(); if (observer) observer.disconnect(); };
}

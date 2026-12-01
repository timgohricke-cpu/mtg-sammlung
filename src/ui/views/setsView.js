// Übersicht aller Papier-Sets mit Fortschritt und Massen-Download.
import { h, clear, fill } from '../dom.js';
import { progressBar } from '../components/overlay.js';
import { sanitizeSearch } from '../../core/security.js';
import { SET_TYPE_LABEL } from '../../config.js';

export function mount(container, ctx) {
  const { repo, bus, toast } = ctx;
  ctx.setTitle('Sets');
  let query = '';
  let onlyLoaded = false;
  let abort = null;

  const search = h('input', { class: 'input search', type: 'search', placeholder: 'Set suchen (Name oder Code)…', 'aria-label': 'Set suchen', maxlength: '80', autocomplete: 'off' });
  const loadedToggle = h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', text: 'Nur geladene' });
  const dlBtn = h('button', { class: 'btn btn-primary', type: 'button', text: 'Alle Sets herunterladen' });
  const dlStatus = h('div', { class: 'dl-status', 'aria-live': 'polite' });
  const summary = h('p', { class: 'muted summary' });
  const list = h('div', { class: 'set-list', role: 'list' });

  container.append(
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
    if (missing === 0) { toast('Alle sichtbaren Sets sind schon geladen.'); return; }
    const ok = await ctx.confirm({
      title: 'Alle Sets herunterladen?',
      text: `${missing} Sets werden nacheinander von Scryfall geladen. Das dauert einige Minuten und braucht je nach Umfang 50–150 MB Speicher. WLAN empfohlen. Du kannst jederzeit abbrechen.`,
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
      clear(dlStatus);
      render();
    }
  });

  function row(set) {
    const comp = repo.completionOf(set.code);
    const meta = `${set.code.toUpperCase()} · ${set.released || 'ohne Datum'} · ${SET_TYPE_LABEL[set.type] || set.type} · ${set.count} Drucke`;
    return h('a', { class: ['set-row', comp && 'loaded'], href: `#/set/${set.code}`, role: 'listitem' },
      set.icon ? h('img', { class: 'set-icon', src: set.icon, alt: '', width: '28', height: '28', loading: 'lazy', referrerpolicy: 'no-referrer' }) : h('span', { class: 'set-icon' }),
      h('div', { class: 'set-main' },
        h('span', { class: 'set-name', text: set.name }),
        h('span', { class: 'set-meta', text: meta }),
        comp ? progressBar(comp.percent, `${set.name} Fortschritt`) : null),
      h('span', { class: 'set-count', text: comp ? `${comp.owned}/${comp.total}` : 'laden' }));
  }

  function render() {
    const sets = repo.visibleSets().filter((s) =>
      (!onlyLoaded || repo.isSetLoaded(s.code)) &&
      (!query || s.name.toLowerCase().includes(query) || s.code.includes(query)));
    const loaded = repo.visibleSets().filter((s) => repo.isSetLoaded(s.code)).length;
    summary.textContent = `${repo.visibleSets().length} Sets · ${loaded} geladen · ${repo.collection.uniqueIdentities()} verschiedene Karten gesammelt`;
    clear(list);
    const frag = document.createDocumentFragment();
    for (const s of sets) frag.append(row(s));
    list.append(frag);
    if (sets.length === 0) list.append(h('p', { class: 'empty', text: repo.sets.length ? 'Kein Set gefunden.' : 'Noch keine Sets geladen.' }));
  }

  render();
  repo.refreshSets().then(render).catch((err) => toast(err.message || 'Sets konnten nicht geladen werden', { type: 'error' }));
  const offs = [bus.on('collection', render), bus.on('settings', render), bus.on('sets', render)];
  return () => { offs.forEach((f) => f()); if (abort) abort.abort(); };
}

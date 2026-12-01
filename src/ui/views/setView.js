// Ein Set: Fortschritt, Filter/Sortierung und Kartenraster (fehlende Karten ausgegraut).
import { h, clear, fill } from '../dom.js';
import { progressBar } from '../components/overlay.js';
import { filterBar } from '../components/filterBar.js';
import { cardGrid, tileState } from '../components/cardGrid.js';
import { buildGroups } from '../../core/groups.js';
import { applyCriteria, defaultCriteria } from '../../core/filters.js';
import { completion } from '../../core/collection.js';
import { isSetCode } from '../../core/security.js';

const remembered = new Map(); // Filter je Set für die Sitzung merken

export function mount(container, ctx, params) {
  const { repo, bus, toast } = ctx;
  const code = String(params.code || '').toLowerCase();
  if (!isSetCode(code)) { ctx.navigate('#/sets'); return () => {}; }
  const set = repo.getSet(code);
  ctx.setTitle(set ? set.name : code.toUpperCase(), '#/sets');

  let groups = [];
  let grid = null;
  let criteria = remembered.get(code) || defaultCriteria();
  const abort = new AbortController();

  const head = h('div', { class: 'set-head' });
  const gridHost = h('div');
  const reloadBtn = h('button', { class: 'btn btn-small', type: 'button', text: 'Neu laden' });
  const bar = filterBar({ criteria, onChange: (c) => { criteria = c; remembered.set(code, c); renderGrid(); } });
  container.append(head, bar.el, gridHost,
    h('div', { class: 'center' }, reloadBtn));

  function renderHead() {
    const c = completion(groups, repo.collection);
    fill(head, 
      h('div', { class: 'set-progress' },
        h('strong', { text: `${c.owned} / ${c.total} Karten` }),
        h('span', { class: 'muted', text: ` · ${c.percent} %` })),
      progressBar(c.percent, 'Set-Fortschritt'));
  }

  function renderGrid() {
    if (grid) grid.destroy();
    const list = applyCriteria(groups, { ...criteria, lang: repo.settings.cardLanguage }, repo.collection);
    grid = cardGrid({
      groups: list,
      stateOf: (g) => tileState(g, repo.collection, repo.settings, code),
      onOpen: (g) => ctx.openCard(g, code),
    });
    fill(gridHost, h('p', { class: 'muted count-line', text: `${list.length} Karten angezeigt` }), grid.el);
  }

  async function load(force = false) {
    fill(gridHost, h('p', { class: 'loading', text: 'Lade Karten…' }));
    try {
      const prints = await repo.getSetPrints(code, {
        force, signal: abort.signal,
        onProgress: ({ loaded, total }) => { const p = gridHost.querySelector('.loading'); if (p) p.textContent = `Lade Karten… ${loaded}/${total}`; },
      });
      groups = buildGroups(prints, 'set');
      bar.setGroups(groups);
      renderHead();
      renderGrid();
    } catch (err) {
      if (abort.signal.aborted) return;
      fill(gridHost, h('p', { class: 'error', text: err.message || 'Laden fehlgeschlagen' }),
        h('button', { class: 'btn', type: 'button', text: 'Erneut versuchen', on: { click: () => load(force) } }));
    }
  }

  reloadBtn.addEventListener('click', () => load(true).then(() => toast('Set aktualisiert')));
  const offs = [
    bus.on('collection', (identity) => { if (!grid) return; renderHead(); grid.update(identity); }),
    bus.on('settings', () => grid && renderGrid()),
  ];
  load();
  return () => { abort.abort(); offs.forEach((f) => f()); if (grid) grid.destroy(); };
}

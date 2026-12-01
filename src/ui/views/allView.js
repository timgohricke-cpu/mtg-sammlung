// Alle Karten über alle geladenen Sets – je Karte (identischer Regeltext) genau eine Kachel.
import { h, clear, fill } from '../dom.js';
import { filterBar } from '../components/filterBar.js';
import { cardGrid, tileState } from '../components/cardGrid.js';
import { applyCriteria, defaultCriteria } from '../../core/filters.js';

let remembered = { ...defaultCriteria(), status: 'missingOrStandard', sort: 'name' };

export function mount(container, ctx) {
  const { repo, bus } = ctx;
  ctx.setTitle('Alle Karten');
  let groups = [];
  let grid = null;
  let criteria = remembered;

  const info = h('div', { class: 'info-box' });
  const gridHost = h('div');
  container.append(info, filterBar({ criteria, showSetSort: true, onChange: (c) => { criteria = c; remembered = c; renderGrid(); } }), gridHost);

  function renderInfo() {
    const visible = repo.visibleSets();
    const loaded = visible.filter((s) => repo.isSetLoaded(s.code)).length;
    fill(info, 
      h('p', { text: `${groups.length} verschiedene Karten aus ${loaded} von ${visible.length} Sets · ${repo.collection.uniqueIdentities()} davon gesammelt.` }),
      loaded < visible.length
        ? h('p', { class: 'muted' }, 'Für die vollständige Liste über alle Sets: ', h('a', { href: '#/sets', text: 'unter „Sets“ alle herunterladen' }), '.')
        : null);
  }

  function renderGrid() {
    if (grid) grid.destroy();
    const list = applyCriteria(groups, criteria, repo.collection);
    grid = cardGrid({
      groups: list,
      stateOf: (g) => tileState(g, repo.collection, repo.settings, null),
      onOpen: (g) => ctx.openCard(g, null),
    });
    fill(gridHost, h('p', { class: 'muted count-line', text: `${list.length} Karten angezeigt` }), grid.el);
  }

  async function load() {
    fill(gridHost, h('p', { class: 'loading', text: 'Lade Karten…' }));
    const hidden = new Set(repo.settings.hiddenSetTypes || []);
    const visibleCodes = new Set(repo.sets.filter((s) => !hidden.has(s.type)).map((s) => s.code));
    groups = (await repo.getAllSummaries())
      .map((s) => ({ ...s, sets: s.sets.filter((c) => visibleCodes.size === 0 || visibleCodes.has(c)) }))
      .filter((s) => s.sets.length > 0);
    renderInfo();
    renderGrid();
  }

  let reloadTimer = null;
  const reloadSoon = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(load, 1500); };
  const offs = [
    bus.on('collection', (identity) => { if (grid) { grid.update(identity); renderInfo(); } }),
    bus.on('settings', load),
    bus.on('set-loaded', reloadSoon),
  ];
  load();
  return () => { clearTimeout(reloadTimer); offs.forEach((f) => f()); if (grid) grid.destroy(); };
}

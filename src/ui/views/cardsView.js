// Karten-Modus (wie die Sammlung in MTG Arena): alle Karten aus allen geladenen Sets – je Karte mit identischem
// Regeltext genau eine Kachel – mit Filtern nach Farbe, Manawert, Typ, Seltenheit, Schlüsselwort, Set und Status.
import { h, fill } from '../dom.js';
import { filterControl } from '../components/filterBar.js';
import { binder } from '../components/binder.js';
import { cardGrid, tileState } from '../components/cardGrid.js';
import { applyCriteria, defaultCriteria } from '../../core/filters.js';

let remembered = { ...defaultCriteria(), sort: 'cmc' };

export function mount(container, ctx) {
  const { repo, bus } = ctx;
  ctx.setTitle('Karten');
  let groups = [];
  let grid = null;
  let criteria = remembered;

  const info = h('div', { class: 'info-box' });
  const gridHost = h('div');
  const bar = filterControl({
    criteria, showSetSort: true, sets: repo.visibleSets(),
    onChange: (c) => { criteria = c; remembered = c; renderGrid(); },
  });
  ctx.setActions(bar.button);
  container.append(info, binder({ title: 'Alle Karten' }, bar.summary, gridHost));

  function renderInfo() {
    const visible = repo.visibleSets();
    const loaded = visible.filter((s) => repo.isSetLoaded(s.code)).length;
    fill(info,
      h('p', { text: `${groups.length} verschiedene Karten aus ${loaded} von ${visible.length} Sets · ${repo.view().uniqueIdentities()} gesammelt` }),
      loaded < visible.length
        ? h('p', { class: 'muted small' }, 'Es fehlen noch Sets. Für alle Karten: ', h('a', { href: '#/sets', text: 'unter „Sets“ alle herunterladen' }), '.')
        : null);
  }

  function renderGrid() {
    if (grid) grid.destroy();
    const list = applyCriteria(groups, { ...criteria, lang: repo.settings.cardLanguage }, repo.view());
    grid = cardGrid({
      groups: list,
      stateOf: (g) => tileState(g, repo.view(), repo.settings, null, repo.ownView()),
      onOpen: (g) => ctx.openCard(g, null),
    });
    fill(gridHost, h('p', { class: 'muted count-line', text: `${list.length} Karten` }), grid.el);
  }

  let destroyed = false;
  async function load() {
    fill(gridHost, h('p', { class: 'loading', text: 'Lade Karten…' }));
    const hidden = new Set(repo.settings.hiddenSetTypes || []);
    const visibleCodes = new Set(repo.sets.filter((s) => !hidden.has(s.type)).map((s) => s.code));
    const prep = (list) => list
      .map((s) => ({ ...s, sets: s.sets.filter((c) => visibleCodes.size === 0 || visibleCodes.has(c)) }))
      .filter((s) => s.sets.length > 0);
    // Erste Karten sofort zeigen (man kann schon tippen), der Rest wird im Hintergrund entpackt.
    const all = await repo.getAllSummaries({
      onPartial: (part) => {
        if (destroyed) return;
        groups = prep(part);
        renderGrid();
        gridHost.prepend(h('p', { class: 'loading-more muted small', role: 'status', text: 'Weitere Karten werden geladen…' }));
      },
    });
    if (destroyed) return;
    groups = prep(all);
    bar.setGroups(groups);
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
  return () => { destroyed = true; clearTimeout(reloadTimer); offs.forEach((f) => f()); if (grid) grid.destroy(); };
}

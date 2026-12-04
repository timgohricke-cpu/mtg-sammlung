// Ein Set im Binder: Set-Logo als Binder-Hintergrund, Fortschritt "x von y", Statistik, alle Karten
// (fehlende ausgegraut) und der Filter oben rechts.
import { h, fill, formatEuro } from '../dom.js';
import { isBasicType, BASIC_LANDS } from '../../core/basics.js';
import { localized } from '../../core/i18n.js';
import { variantTags, compareCollectorNumbers } from '../../core/variants.js';
import { progressBar } from '../components/overlay.js';
import { colorStrip } from '../components/colorStrip.js';
import { colorBreakdown } from '../../core/filters.js';
import { filterControl } from '../components/filterBar.js';
import { cardGrid, tileState } from '../components/cardGrid.js';
import { binder } from '../components/binder.js';
import { openSetStats } from '../components/setStats.js';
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

  const filter = filterControl({ criteria, onChange: (c) => { criteria = c; remembered.set(code, c); renderGrid(); } });
  ctx.setActions(filter.button);

  const head = h('div', { class: 'set-head' });
  const basicsHost = h('div');
  let setValue = null;
  const gridHost = h('div');
  const statsBtn = h('button', { class: 'btn btn-small', type: 'button', text: '📊 Statistik' });
  statsBtn.addEventListener('click', () => openSetStats(ctx, code, {
    showMissing: () => { filter.apply({ status: 'missing' }); toast('Es werden nur die fehlenden Karten gezeigt – im Filter oben rechts änderbar.'); },
  }));
  const reloadBtn = h('button', { class: 'btn btn-small', type: 'button', text: 'Neu laden' });
  container.append(
    binder({ logo: set && set.icon, title: set ? `${set.name} · ${code.toUpperCase()}` : code.toUpperCase() },
      head, basicsHost, filter.summary, gridHost),
    h('div', { class: 'center' }, reloadBtn));

  function renderHead() {
    const c = completion(groups, repo.view());
    fill(head,
      h('div', { class: 'set-progress' },
        h('strong', { text: `${c.owned} von ${c.total} Karten` }),
        h('span', { class: 'muted', text: ` · ${c.percent} %` }),
        h('strong', { class: 'set-value', title: 'Wert der eingetragenen Karten in diesem Set', text: setValue === null ? '' : formatEuro(setValue) }),
        statsBtn),
      progressBar(c.percent, 'Set-Fortschritt'),
      colorStrip(colorBreakdown(groups, repo.view())));
  }

  function renderGrid() {
    if (grid) grid.destroy();
    const list = applyCriteria(groups, { ...criteria, lang: repo.settings.cardLanguage }, repo.view());
    grid = cardGrid({
      groups: list,
      stateOf: (g) => tileState(g, repo.view(), repo.settings, code, repo.ownView()),
      onOpen: (g) => ctx.openCard(g, code),
    });
    fill(gridHost, h('p', { class: 'muted count-line', text: `${list.length} Karten` }), grid.el);
  }

  async function load(force = false) {
    fill(gridHost, h('p', { class: 'loading', text: 'Lade Karten…' }));
    try {
      const prints = await repo.getSetPrints(code, {
        force, signal: abort.signal,
        onProgress: ({ loaded, total, phase }) => { const p = gridHost.querySelector('.loading'); if (p) p.textContent = phase === 'de' ? 'Lade deutsche Karten…' : `Lade Karten… ${loaded}/${total}`; },
      });
      groups = buildGroups(prints, 'set');
      filter.setGroups(groups);
      renderBasics(prints);
      refreshValue();
      renderHead();
      renderGrid();
    } catch (err) {
      if (abort.signal.aborted) return;
      fill(gridHost, h('p', { class: 'error', text: err.message || 'Laden fehlgeschlagen' }),
        h('button', { class: 'btn', type: 'button', text: 'Erneut versuchen', on: { click: () => load(force) } }));
    }
  }

  async function refreshValue() {
    try { setValue = (await repo.collectionValue()).bySet.get(code) || 0; } catch { setValue = null; }
    if (groups.length) renderHead();
  }

  /** Standardländer dieses Sets – inkl. Spezial-Art (Full Art, Showcase …) – einzeln mit Anzahl. */
  function renderBasics(prints) {
    const lang = repo.settings.cardLanguage;
    const basics = prints.filter((p) => isBasicType(p.typeLine))
      .sort((a, b) => BASIC_LANDS.findIndex((x) => x.key === a.name) - BASIC_LANDS.findIndex((x) => x.key === b.name) || compareCollectorNumbers(a.cn, b.cn));
    if (!basics.length) { fill(basicsHost); return; }
    const totals = repo.basicTotals();
    fill(basicsHost, h('details', { class: 'set-basics', open: true },
      h('summary', {}, h('strong', { text: `Standardländer in diesem Set (${basics.length})` }),
        h('span', { class: 'muted small', text: ' · zählen zu deinen Standardländern insgesamt' })),
      h('div', { class: 'set-basics-row' }, basics.map((p) => {
        const L = localized(p, lang);
        const own = ['nonfoil', 'foil', 'etched'].reduce((s, f) => s + repo.collection.count(p.id, f), 0);
        const tags = variantTags(p).filter((t) => t !== 'Promo');
        const btn = h('button', { class: ['basic-print', own > 0 ? 'owned' : 'missing'], type: 'button', 'aria-label': `${L.name} #${p.cn}${tags.length ? ' ' + tags.join(' ') : ''}, ${own} Stück` },
          L.img ? h('img', { src: L.img.s, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : h('span', { text: L.name }),
          own > 0 ? null : h('div', { class: 'veil', 'aria-hidden': 'true' }),
          h('span', { class: 'basic-print-label', text: tags[0] || `#${p.cn}` }),
          own > 0 ? h('span', { class: 'badge badge-ok basic-print-count', text: `${own}×` }) : null);
        btn.addEventListener('click', () => { const g = groups.find((x) => x.identity === p.identity); if (g) ctx.openCard(g, code); });
        return btn;
      })),
      h('p', { class: 'muted small', text: BASIC_LANDS.filter((b) => totals[b.key].total > 0 && basics.some((p) => p.name === b.key))
        .map((b) => `${b.de}: ${totals[b.key].total} insgesamt`).join(' · ') || 'Tippe ein Land an, um Spezial-Art-Versionen einzutragen.' })));
  }

  reloadBtn.addEventListener('click', () => load(true).then(() => toast('Set aktualisiert')));
  // Direkt geöffnet (z. B. per Lesezeichen): Set-Liste nachladen, damit Name und Logo erscheinen.
  if (!set) repo.refreshSets().then(() => { if (repo.getSet(code) && !abort.signal.aborted) ctx.navigate(`#/set/${code}`); }).catch(() => {});
  const offs = [
    bus.on('collection', (identity) => {
      if (!grid) return;
      renderHead(); grid.update(identity);
      const cached = repo.printCache.get(code); if (cached) renderBasics(cached);
      refreshValue();
    }),
    bus.on('settings', () => grid && renderGrid()),
  ];
  load();
  return () => { abort.abort(); offs.forEach((f) => f()); if (grid) grid.destroy(); };
}

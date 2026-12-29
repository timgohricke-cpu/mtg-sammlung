// Ein Set im Binder: Set-Logo als Binder-Hintergrund, Fortschritt "x von y", Statistik, alle Karten
// (fehlende ausgegraut) und der Filter oben rechts.
import { h, fill, formatEuro } from '../dom.js';
import { progressBar } from '../components/overlay.js';
import { colorStrip } from '../components/colorStrip.js';
import { colorBreakdown } from '../../core/filters.js';
import { filterControl } from '../components/filterBar.js';
import { cardGrid, tileState } from '../components/cardGrid.js';
import { binder } from '../components/binder.js';
import { openSetStats } from '../components/setStats.js';
import { buildGroups, splitBasicPrints } from '../../core/groups.js';
import { applyCriteria, defaultCriteria } from '../../core/filters.js';
import { completion } from '../../core/collection.js';
import { isSetCode } from '../../core/security.js';
import { standardFinish } from '../../core/variants.js';
import { localized } from '../../core/i18n.js';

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
  let setValue = null;
  const gridHost = h('div');
  const statsBtn = h('button', { class: 'btn btn-small', type: 'button', text: '📊 Statistik' });
  statsBtn.addEventListener('click', () => openSetStats(ctx, code, {
    showMissing: () => { filter.apply({ status: 'missing' }); toast('Es werden nur die fehlenden Karten gezeigt – im Filter oben rechts änderbar.'); },
  }));
  const reloadBtn = h('button', { class: 'btn btn-small', type: 'button', text: 'Neu laden' });
  // Schnell eintragen: Antippen = +1 (mit Rückgängig), lange drücken = Details
  const quickBtn = h('button', { class: 'chip quick-toggle', type: 'button' });
  const quickHint = h('p', { class: 'muted small quick-hint' });
  function renderQuick() {
    const on = !!repo.settings.quickAdd;
    quickBtn.setAttribute('aria-pressed', String(on));
    quickBtn.textContent = on ? '⚡ Schnell eintragen: an' : '⚡ Schnell eintragen';
    quickHint.textContent = on ? 'Antippen = +1 · lange drücken = Details & Varianten' : '';
  }
  quickBtn.addEventListener('click', async () => { await repo.updateSettings({ quickAdd: !repo.settings.quickAdd }); renderQuick(); });
  renderQuick();

  async function quickAdd(g) {
    const p = g.basicPrint ? g.standard : (g.prints.find((x) => x.isStandard) || g.standard);
    const finish = standardFinish(p);
    await repo.addCopy(p, finish, 1);
    const n = repo.collection.count(p.id, finish);
    const name = localized(p, repo.settings.cardLanguage).name;
    toast(`${name} +1 (jetzt ${n}×${finish === 'nonfoil' ? '' : ' Foil'})`, {
      duration: 4000,
      action: { label: 'Rückgängig', fn: () => repo.addCopy(p, finish, -1) },
    });
  }
  container.append(
    binder({ logo: set && set.icon, title: set ? `${set.name} · ${code.toUpperCase()}` : code.toUpperCase() },
      head, h('div', { class: 'row wrap quick-row' }, quickBtn, quickHint), filter.summary, gridHost),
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
    const list = applyCriteria(splitBasicPrints(groups), { ...criteria, lang: repo.settings.cardLanguage }, repo.view());
    grid = cardGrid({
      groups: list,
      stateOf: (g) => tileState(g, repo.view(), repo.settings, code, repo.ownView()),
      onOpen: (g) => (repo.settings.quickAdd ? quickAdd(g) : ctx.openCard(g, code)),
      onLongPress: (g) => ctx.openCard(g, code),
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

  reloadBtn.addEventListener('click', () => load(true).then(() => toast('Set aktualisiert')));
  // Direkt geöffnet (z. B. per Lesezeichen): Set-Liste nachladen, damit Name und Logo erscheinen.
  if (!set) repo.refreshSets().then(() => { if (repo.getSet(code) && !abort.signal.aborted) ctx.navigate(`#/set/${code}`); }).catch(() => {});
  const offs = [
    bus.on('collection', (identity) => {
      if (!grid) return;
      renderHead(); grid.update(identity);
      refreshValue();
    }),
    bus.on('settings', () => grid && renderGrid()),
  ];
  load();
  return () => { abort.abort(); offs.forEach((f) => f()); if (grid) grid.destroy(); };
}

// Set-Statistik: je Seltenheit gesammelt/gesamt (jede Karte zählt pro Set nur einmal, egal wie oft man sie hat),
// Exemplare insgesamt (Varianten egal), Liste der fehlenden Karten und Anzahl je gesammelter Karte.
import { h, fill } from '../dom.js';
import { openOverlay, progressBar, toast } from './overlay.js';
import { RARITY_LABEL, RARITY_ORDER } from '../../config.js';
import { displayName } from '../../core/i18n.js';
import { compareCollectorNumbers } from '../../core/variants.js';
import { colorDot } from './colorStrip.js';

export function openSetStats(ctx, code, { showMissing } = {}) {
  const { repo } = ctx;
  const lang = repo.settings.cardLanguage;
  const set = repo.getSet(code);
  return openOverlay({
    kind: 'sheet', label: 'Set-Statistik',
    async build(panel, api) {
      const body = h('div', { class: 'stats-body' }, h('p', { class: 'loading', text: 'Berechne…' }));
      panel.append(
        h('div', { class: 'sheet-head' },
          h('h2', { class: 'sheet-title', text: `Statistik · ${set ? set.name : code.toUpperCase()}` }),
          h('button', { class: 'btn btn-icon', type: 'button', 'aria-label': 'Schließen', text: '✕', on: { click: () => api.close() } })),
        body);
      let stats;
      try { stats = await repo.setStats(code); } catch (err) { fill(body, h('p', { class: 'error', text: err.message })); return; }

      const rarities = Object.keys(stats.byRarity).sort((a, b) => (RARITY_ORDER[a] ?? 9) - (RARITY_ORDER[b] ?? 9));
      const table = h('table', { class: 'stats-table' },
        h('thead', {}, h('tr', {}, h('th', { text: 'Seltenheit' }), h('th', { text: 'Gesammelt' }), h('th', { text: '' }))),
        h('tbody', {}, rarities.map((r) => {
          const v = stats.byRarity[r];
          const pct = v.total ? (v.owned / v.total) * 100 : 0;
          return h('tr', { class: `rarity-${r}` },
            h('td', {}, h('span', { class: `rarity-dot r-${r}`, 'aria-hidden': 'true' }), RARITY_LABEL[r] || r),
            h('td', { text: `${v.owned} von ${v.total}` }),
            h('td', { class: 'bar-cell' }, progressBar(pct, `${RARITY_LABEL[r] || r}: ${v.owned} von ${v.total}`)));
        })),
        h('tfoot', {}, h('tr', {}, h('th', { text: 'Gesamt' }), h('th', { text: `${stats.ownedCount} von ${stats.total}` }),
          h('th', { class: 'bar-cell' }, progressBar(stats.total ? (stats.ownedCount / stats.total) * 100 : 0, 'Gesamt')))));

      const colorTable = h('table', { class: 'stats-table stats-colors' },
        h('thead', {}, h('tr', {}, h('th', { text: 'Farbe' }), h('th', { text: 'Gesammelt' }), h('th', { text: '' }))),
        h('tbody', {}, stats.byColor.map((v) => h('tr', {},
          h('td', {}, colorDot(v.key), v.label),
          h('td', { text: `${v.owned} von ${v.total}` }),
          h('td', { class: 'bar-cell' }, progressBar(v.total ? (v.owned / v.total) * 100 : 0, `${v.label}: ${v.owned} von ${v.total}`))))));

      const listHost = h('div', { class: 'stats-list' });
      const byRarityThenNumber = (a, b) => (RARITY_ORDER[b.rarity] ?? 9) - (RARITY_ORDER[a.rarity] ?? 9) || compareCollectorNumbers(a.cn, b.cn);
      const showList = (kind) => {
        if (kind === 'missing') {
          const list = [...stats.missing].sort(byRarityThenNumber);
          fill(listHost, h('h3', { text: `Fehlende Karten (${list.length})` }),
            list.length ? h('ul', { class: 'plain-list' }, list.map((g) => h('li', {},
              h('button', { class: 'link-btn', type: 'button', text: `#${g.cn} ${displayName(g.standard, lang)}`, on: { click: () => { api.close(); ctx.openCard && ctx.openCard(g, code); } } }),
              h('span', { class: `rarity-tag r-${g.rarity}`, text: RARITY_LABEL[g.rarity] || g.rarity })))) : h('p', { text: 'Nichts – das Set ist komplett! 🎉' }),
            showMissing ? h('button', { class: 'btn', type: 'button', text: 'Fehlende im Binder zeigen', on: { click: () => { api.close(); showMissing(); } } }) : null);
        } else {
          const list = [...stats.owned].sort((a, b) => byRarityThenNumber(a.group, b.group));
          fill(listHost, h('h3', { text: `Gesammelte Karten (${list.length})` }),
            h('ul', { class: 'plain-list' }, list.map((o) => h('li', {},
              h('span', { text: `#${o.group.cn} ${displayName(o.group.standard, lang)}` }),
              h('strong', { class: 'qty', text: `${o.copies}×`, title: `Insgesamt ${o.copies} Exemplare (alle Varianten und Sets), davon ${o.copiesHere} aus diesem Set` })))));
        }
      };

      fill(body,
        table,
        h('h3', { text: 'Nach Farbe' }),
        colorTable,
        h('div', { class: 'stat-tiles' },
          h('div', { class: 'stat-tile' }, h('strong', { text: String(stats.ownedCount) }), h('span', { text: 'verschiedene Karten' })),
          h('div', { class: 'stat-tile' }, h('strong', { text: String(stats.copies) }), h('span', { text: 'Exemplare aus diesem Set (alle Varianten)' })),
          h('div', { class: 'stat-tile' }, h('strong', { text: String(stats.missing.length) }), h('span', { text: 'fehlen noch' }))),
        h('div', { class: 'row wrap' },
          h('button', { class: 'btn', type: 'button', text: 'Fehlende anzeigen', on: { click: () => showList('missing') } }),
          h('button', { class: 'btn', type: 'button', text: 'Gesammelte mit Anzahl', on: { click: () => showList('owned') } })),
        listHost);
      if (!stats.total) toast('Für dieses Set sind keine Karten geladen.');
    },
  });
}

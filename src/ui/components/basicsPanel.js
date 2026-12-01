// Standardländer-Panel: Anzahl je Standardland eingeben, erhöhen, verringern – gilt für alle Sets.
import { h, fill } from '../dom.js';
import { manaSymbol } from './symbols.js';
import { BASIC_LANDS, MAX_BASICS } from '../../core/basics.js';
import { clampInt } from '../../core/security.js';

export function basicsPanel(ctx, { open = false } = {}) {
  const { repo, toast } = ctx;
  const summary = h('summary', {});
  const list = h('div', { class: 'basics-list' });
  const showSnow = h('input', { type: 'checkbox' });
  const el = h('details', { class: 'basics-panel', open },
    summary,
    h('p', { class: 'muted small', text: 'Standardländer zählen unabhängig vom Set: Hast du Wälder, ist „Wald“ in jedem Set gesammelt. Hier trägst du normale Standardländer ein; Spezial-Art-Versionen (Full Art usw.) trägst du im jeweiligen Set ein – sie zählen hier automatisch mit.' }),
    list,
    h('label', { class: 'check small' }, showSnow, h('span', { text: 'Verschneite Standardländer zeigen' })));

  function renderSummary() {
    const totals = repo.basicTotals();
    const total = BASIC_LANDS.reduce((s, b) => s + totals[b.key].total, 0);
    fill(summary, h('strong', { text: 'Standardländer' }), h('span', { class: 'muted', text: ` · ${total} Stück` }),
      ...BASIC_LANDS.filter((b) => !b.snow && totals[b.key].total).map((b) => h('span', { class: 'basic-mini' }, manaSymbol(b.color, { size: 14 }), String(totals[b.key].total))));
    for (const el of list.querySelectorAll('[data-basic]')) {
      const t = totals[el.dataset.basic];
      el.textContent = t.prints ? `insgesamt ${t.total} (davon ${t.prints} aus Sets, z. B. Full Art)` : '';
    }
  }

  function row(b) {
    const input = h('input', { class: 'input input-narrow', type: 'number', min: '0', max: String(MAX_BASICS), inputmode: 'numeric', value: String(repo.basics[b.key] || 0), 'aria-label': `Anzahl ${b.de}` });
    const set = async (n) => {
      try { input.value = String(await repo.setBasic(b.key, clampInt(n, 0, MAX_BASICS))); } catch (err) { toast(err.message, { type: 'error' }); }
      renderSummary();
    };
    input.addEventListener('change', () => set(input.value));
    return h('div', { class: 'basic-row' },
      manaSymbol(b.color, { size: 22, label: b.de }),
      h('span', { class: 'basic-name' }, h('span', { text: b.de }), h('span', { class: 'muted small basic-total', dataset: { basic: b.key } })),
      h('div', { class: 'stepper' },
        h('button', { class: 'btn btn-icon', type: 'button', 'aria-label': `${b.de} weniger`, text: '−', on: { click: () => set(Number(input.value) - 1) } }),
        input,
        h('button', { class: 'btn btn-icon btn-primary', type: 'button', 'aria-label': `${b.de} mehr`, text: '+', on: { click: () => set(Number(input.value) + 1) } })));
  }

  function render() {
    fill(list, BASIC_LANDS.filter((b) => showSnow.checked || !b.snow || repo.basics[b.key]).map(row));
    renderSummary();
  }
  showSnow.addEventListener('change', render);
  render();
  let off = null;
  off = repo.bus.on('collection', () => { if (!el.isConnected && el.dataset.mounted) { off(); return; } renderSummary(); });
  queueMicrotask(() => { el.dataset.mounted = '1'; });
  return el;
}

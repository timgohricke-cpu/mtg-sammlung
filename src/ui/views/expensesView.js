// Ausgaben: was wurde insgesamt für Karten ausgegeben – mit Monaten, Arten und Vergleich zum Sammlungswert.
import { h, fill, formatEuro } from '../dom.js';
import { progressBar } from '../components/overlay.js';
import { openExpenseDialog } from '../components/expenseDialog.js';
import { EXPENSE_CATEGORIES, summarizeExpenses, centsToEuro } from '../../core/expenses.js';

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const monthLabel = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

export function mount(container, ctx) {
  const { repo, bus } = ctx;
  ctx.setTitle('Ausgaben', '#/sets');
  const addBtn = h('button', { class: 'btn btn-primary', type: 'button', text: '+ Ausgabe' });
  addBtn.addEventListener('click', () => openExpenseDialog(ctx));
  ctx.setActions(addBtn);
  const top = h('section', { class: 'overview' });
  const cats = h('section', { class: 'card-section' });
  const list = h('div', { class: 'expense-list' });
  container.append(top, cats, list);

  async function render() {
    const items = await repo.listExpenses();
    const sum = summarizeExpenses(items);
    let value = null;
    try { value = await repo.collectionValue(); } catch { /* ohne Kartendaten */ }
    const diff = value ? value.total - centsToEuro(sum.total) : null;
    fill(top,
      h('div', { class: 'overview-head' }, h('span', { class: 'muted', text: 'Insgesamt ausgegeben' }), h('strong', { class: 'overview-value', text: formatEuro(centsToEuro(sum.total)) })),
      h('p', { class: 'small', text: `${sum.count} Einträge${sum.boosters ? ` · ${sum.boosters} Booster (Ø ${formatEuro(centsToEuro((sum.byCategory.booster || 0) / sum.boosters))})` : ''}` }),
      value ? h('p', { class: 'small' },
        h('span', { text: `Aktueller Sammlungswert: ${formatEuro(value.total)} · ` }),
        h('strong', { class: diff >= 0 ? 'pos' : 'neg', text: `${diff >= 0 ? '+' : '−'}${formatEuro(Math.abs(diff))} ${diff >= 0 ? 'mehr wert als ausgegeben' : 'weniger wert als ausgegeben'}` })) : null);

    const catEntries = Object.entries(sum.byCategory).sort((a, b) => b[1] - a[1]);
    fill(cats, h('h2', { text: 'Nach Art' }),
      catEntries.length ? catEntries.map(([k, cents]) => h('div', { class: 'cat-row' },
        h('span', { text: EXPENSE_CATEGORIES[k] || k }),
        progressBar(sum.total ? (cents / sum.total) * 100 : 0, EXPENSE_CATEGORIES[k]),
        h('strong', { text: formatEuro(centsToEuro(cents)) }))) : h('p', { class: 'muted small', text: 'Noch keine Ausgaben. Tippe oben rechts auf „+ Ausgabe“ – Booster-Preise kannst du auch direkt beim „Booster öffnen“ eintragen.' }));

    const byMonth = new Map();
    for (const e of items) { const m = e.date.slice(0, 7); if (!byMonth.has(m)) byMonth.set(m, []); byMonth.get(m).push(e); }
    fill(list, [...byMonth.entries()].map(([m, entries]) => h('section', { class: 'expense-month' },
      h('h3', {}, h('span', { text: monthLabel(m) }), h('span', { class: 'muted', text: formatEuro(centsToEuro(sum.byMonth[m])) })),
      entries.map((e) => {
        const set = e.set ? repo.getSet(e.set) : null;
        return h('div', { class: 'expense-row' },
          h('div', { class: 'grow' },
            h('strong', { text: `${EXPENSE_CATEGORIES[e.category]}${e.qty > 1 ? ` × ${e.qty}` : ''}` }),
            h('span', { class: 'muted small', text: [new Date(e.date + 'T12:00:00').toLocaleDateString('de-DE'), set ? set.name : null, e.note || null].filter(Boolean).join(' · ') })),
          h('strong', { text: formatEuro(centsToEuro(e.cents)) }),
          h('button', { class: 'btn btn-icon btn-small', type: 'button', 'aria-label': 'Bearbeiten', text: '✎', on: { click: () => openExpenseDialog(ctx, e) } }),
          h('button', { class: 'btn btn-icon btn-small', type: 'button', 'aria-label': 'Löschen', text: '🗑', on: { click: async () => {
            const ok = await ctx.confirm({ title: 'Ausgabe löschen?', text: `${EXPENSE_CATEGORIES[e.category]} vom ${new Date(e.date + 'T12:00:00').toLocaleDateString('de-DE')} über ${formatEuro(centsToEuro(e.cents))}`, confirmLabel: 'Löschen', danger: true });
            if (ok) await repo.deleteExpense(e.id);
          } } }));
      }))));
  }

  const offs = [bus.on('expenses', render), bus.on('collection', render)];
  render();
  return () => offs.forEach((f) => f());
}

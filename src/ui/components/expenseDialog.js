// Dialog "Ausgabe eintragen" – wird von der Ausgaben-Seite, dem Booster-Modus und dem Kartenblatt benutzt.
import { h } from '../dom.js';
import { openOverlay } from './overlay.js';
import { EXPENSE_CATEGORIES, parseEuro, newExpenseId } from '../../core/expenses.js';
import { localDate } from '../../data/repository.js';
import { clampInt } from '../../core/security.js';

/**
 * @param {object} ctx
 * @param {object} [preset]  { category, set, note, qty, cents, date, id } – id gesetzt = bearbeiten
 * @returns {Promise<object|null>} gespeicherte Ausgabe oder null
 */
export function openExpenseDialog(ctx, preset = {}) {
  const { repo, toast } = ctx;
  return new Promise((resolve) => {
    openOverlay({
      kind: 'dialog', label: 'Ausgabe eintragen',
      onClose: (r) => resolve(r && r.id ? r : null),
      build(panel, api) {
        const date = h('input', { class: 'input', type: 'date', value: preset.date || localDate(new Date(repo.now())), max: '2100-12-31', 'aria-label': 'Datum' });
        const amount = h('input', { class: 'input', type: 'text', inputmode: 'decimal', placeholder: '0,00', autocomplete: 'off', 'aria-label': 'Betrag in Euro',
          value: preset.cents ? (preset.cents / 100).toFixed(2).replace('.', ',') : '' });
        const qty = h('input', { class: 'input input-narrow', type: 'number', min: '1', max: '999', value: String(preset.qty || 1), 'aria-label': 'Anzahl' });
        const category = h('select', { class: 'select', 'aria-label': 'Art' },
          Object.entries(EXPENSE_CATEGORIES).map(([k, label]) => h('option', { value: k, text: label, selected: (preset.category || 'booster') === k })));
        const sets = repo.visibleSets();
        const set = h('select', { class: 'select', 'aria-label': 'Set' },
          h('option', { value: '', text: '– kein bestimmtes Set –' }),
          sets.map((s) => h('option', { value: s.code, text: `${s.name} (${s.code.toUpperCase()})`, selected: preset.set === s.code })));
        const note = h('input', { class: 'input', type: 'text', maxlength: '80', placeholder: 'z. B. Laden, Händler, Kartenname', value: preset.note || '', 'aria-label': 'Notiz' });
        const error = h('p', { class: 'error small', role: 'alert' });
        const save = h('button', { class: 'btn btn-primary', type: 'button', text: preset.id ? 'Speichern' : 'Eintragen' });
        save.addEventListener('click', async () => {
          const cents = parseEuro(amount.value);
          if (cents === null) { error.textContent = 'Bitte einen gültigen Betrag eingeben, z. B. 4,99.'; amount.focus(); return; }
          try {
            const saved = await repo.saveExpense({
              id: preset.id || newExpenseId(), date: date.value, cents, category: category.value,
              qty: clampInt(qty.value, 1, 999), set: set.value || null, note: note.value, createdAt: preset.createdAt,
            });
            toast(`Ausgabe eingetragen: ${(cents / 100).toFixed(2).replace('.', ',')} €`);
            api.close(saved);
          } catch (err) { error.textContent = err.message; }
        });
        panel.append(
          h('h2', { class: 'dialog-title', text: preset.id ? 'Ausgabe bearbeiten' : 'Ausgabe eintragen' }),
          h('div', { class: 'row wrap' }, h('label', { class: 'field grow' }, h('span', { text: 'Betrag (gesamt, €)' }), amount), h('label', { class: 'field' }, h('span', { text: 'Anzahl' }), qty)),
          h('label', { class: 'field' }, h('span', { text: 'Art' }), category),
          h('label', { class: 'field' }, h('span', { text: 'Datum' }), date),
          h('label', { class: 'field' }, h('span', { text: 'Set (optional)' }), set),
          h('label', { class: 'field' }, h('span', { text: 'Notiz (optional)' }), note),
          error,
          h('div', { class: 'dialog-actions' }, h('button', { class: 'btn', type: 'button', text: 'Abbrechen', on: { click: () => api.close(null) } }), save));
        amount.focus();
      },
    });
  });
}

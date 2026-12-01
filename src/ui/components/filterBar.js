// Filter- und Sortierleiste. Baut sich aus den Registern in core/filters.js – neue Filter erscheinen automatisch.
import { h } from '../dom.js';
import { STATUS_FILTERS, SORTS, COLOR_CATEGORIES, TYPE_CATEGORIES, defaultCriteria } from '../../core/filters.js';
import { RARITY_LABEL } from '../../config.js';
import { sanitizeSearch } from '../../core/security.js';

export function filterBar({ criteria = defaultCriteria(), onChange, showSetSort = false }) {
  let state = { ...defaultCriteria(), ...criteria };
  const emit = () => onChange({ ...state });
  let debounce = null;

  const search = h('input', {
    class: 'input search', type: 'search', placeholder: 'Name, Typ oder Text suchen…', 'aria-label': 'Suche',
    maxlength: '80', autocomplete: 'off', spellcheck: 'false', value: state.text,
  });
  search.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => { state.text = sanitizeSearch(search.value); emit(); }, 200);
  });

  const statusRow = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Status' });
  for (const [key, def] of Object.entries(STATUS_FILTERS)) {
    const chip = h('button', { class: ['chip', state.status === key && 'active'], type: 'button', role: 'radio', 'aria-checked': String(state.status === key), text: def.label, dataset: { key } });
    chip.addEventListener('click', () => {
      state.status = key;
      for (const c of statusRow.children) { const on = c.dataset.key === key; c.classList.toggle('active', on); c.setAttribute('aria-checked', String(on)); }
      emit();
    });
    statusRow.append(chip);
  }

  const sortSelect = h('select', { class: 'select', 'aria-label': 'Sortieren nach' },
    Object.entries(SORTS)
      .filter(([k]) => showSetSort || k !== 'sets')
      .map(([k, def]) => h('option', { value: k, text: def.label, selected: state.sort === k })));
  sortSelect.addEventListener('change', () => { state.sort = sortSelect.value; emit(); });

  const dirBtn = h('button', { class: 'btn btn-icon', type: 'button', 'aria-label': 'Sortierrichtung umkehren', text: state.dir === 'desc' ? '↓' : '↑' });
  dirBtn.addEventListener('click', () => { state.dir = state.dir === 'desc' ? 'asc' : 'desc'; dirBtn.textContent = state.dir === 'desc' ? '↓' : '↑'; emit(); });

  const toggleChips = (label, items, field) => {
    const row = h('div', { class: 'chips', role: 'group', 'aria-label': label });
    for (const it of items) {
      const chip = h('button', { class: ['chip', 'chip-small', state[field].includes(it.key) && 'active', field === 'colors' && `c-${it.key}`], type: 'button', 'aria-pressed': String(state[field].includes(it.key)), text: it.label });
      chip.addEventListener('click', () => {
        const set = new Set(state[field]);
        if (set.has(it.key)) set.delete(it.key); else set.add(it.key);
        state[field] = [...set];
        chip.classList.toggle('active', set.has(it.key));
        chip.setAttribute('aria-pressed', String(set.has(it.key)));
        emit();
      });
      row.append(chip);
    }
    return row;
  };

  const more = h('details', { class: 'more-filters' },
    h('summary', { text: 'Weitere Filter (Farbe, Seltenheit, Typ)' }),
    toggleChips('Farbe', COLOR_CATEGORIES, 'colors'),
    toggleChips('Seltenheit', Object.entries(RARITY_LABEL).map(([key, label]) => ({ key, label })), 'rarities'),
    toggleChips('Kartentyp', [...TYPE_CATEGORIES, { key: 'other', label: 'Sonstige' }], 'types'),
  );

  return h('div', { class: 'filter-bar' },
    search,
    statusRow,
    h('div', { class: 'sort-row' }, h('span', { class: 'muted', text: 'Sortieren:' }), sortSelect, dirBtn),
    more,
  );
}

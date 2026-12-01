// Filterleiste im Stil von MTG Arena: Suche, Farben, Manawert, Status, Sortierung –
// und ein Filterblatt für Kartentyp, Seltenheit, Schlüsselwörter, Farbmodus und Sets.
// Baut sich aus den Registern in core/filters.js – neue Filter erscheinen automatisch.
import { h, fill } from '../dom.js';
import { openOverlay } from './overlay.js';
import { manaSymbol } from './symbols.js';
import {
  STATUS_FILTERS, SORTS, COLOR_CATEGORIES, COLOR_MODES, TYPE_CATEGORIES, CMC_BUCKETS, cmcLabel,
  defaultCriteria, activeFilterCount, keywordStats,
} from '../../core/filters.js';
import { keywordLabel } from '../../core/i18n.js';
import { RARITY_LABEL } from '../../config.js';
import { sanitizeSearch } from '../../core/security.js';

const ARRAY_KEYS = ['colors', 'cmc', 'types', 'rarities', 'keywords', 'sets'];

/**
 * @param {object} o
 * @param {object} o.criteria       Startwerte
 * @param {Function} o.onChange     wird mit neuen Kriterien aufgerufen
 * @param {Array} [o.sets]          Set-Liste für den Set-Filter (nur im Karten-Modus)
 * @param {boolean} [o.showSetSort] Sortierung "Anzahl Sets" anbieten
 * @returns {{ el: HTMLElement, setGroups(groups: Array): void, get criteria(): object }}
 */
export function filterBar({ criteria = defaultCriteria(), onChange, sets = null, showSetSort = false }) {
  let state = { ...defaultCriteria(), ...criteria };
  for (const k of ARRAY_KEYS) state[k] = [...state[k]];
  let groups = [];
  let debounce = null;
  const emit = () => { refreshBadge(); onChange({ ...state }); };

  const toggleIn = (key, value) => {
    const s = new Set(state[key]);
    if (s.has(value)) s.delete(value); else s.add(value);
    state[key] = [...s];
    return s.has(value);
  };

  // --- Suche ---
  const search = h('input', {
    class: 'input search', type: 'search', placeholder: 'Name, Typ oder Text suchen…', 'aria-label': 'Suche',
    maxlength: '80', autocomplete: 'off', spellcheck: 'false', value: state.text,
  });
  search.addEventListener('input', () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => { state.text = sanitizeSearch(search.value); emit(); }, 200);
  });

  // --- Filter-Knopf mit Zähler ---
  const badge = h('span', { class: 'filter-count' });
  const filterBtn = h('button', { class: 'btn filter-btn', type: 'button', 'aria-label': 'Weitere Filter öffnen' }, h('span', { text: 'Filter' }), badge);
  filterBtn.addEventListener('click', () => openSheet());
  function refreshBadge() {
    const n = activeFilterCount(state);
    badge.textContent = n ? String(n) : '';
    badge.hidden = n === 0;
    syncQuickRows();
  }

  // --- Farben (Mana-Symbole) ---
  const colorRow = h('div', { class: 'quick-row', role: 'group', 'aria-label': 'Farben' });
  for (const c of COLOR_CATEGORIES) {
    const btn = h('button', { class: 'sym-btn', type: 'button', 'aria-pressed': 'false', 'aria-label': c.label, title: c.label, dataset: { key: c.key } },
      c.key === 'M' ? h('span', { class: 'sym-multi', text: 'M' }) : manaSymbol(c.key, { size: 26, label: c.label }));
    btn.addEventListener('click', () => { toggleIn('colors', c.key); emit(); });
    colorRow.append(btn);
  }

  // --- Manawert ---
  const cmcRow = h('div', { class: 'quick-row', role: 'group', 'aria-label': 'Manawert' });
  for (const b of CMC_BUCKETS) {
    const btn = h('button', { class: 'cmc-btn', type: 'button', 'aria-pressed': 'false', 'aria-label': `Manawert ${cmcLabel(b)}`, text: cmcLabel(b), dataset: { key: String(b) } });
    btn.addEventListener('click', () => { toggleIn('cmc', b); emit(); });
    cmcRow.append(btn);
  }

  function syncQuickRows() {
    for (const b of colorRow.children) setPressed(b, state.colors.includes(b.dataset.key));
    for (const b of cmcRow.children) setPressed(b, state.cmc.includes(Number(b.dataset.key)));
    for (const b of statusRow.children) { const on = b.dataset.key === state.status; b.classList.toggle('active', on); b.setAttribute('aria-checked', String(on)); }
  }

  // --- Status ---
  const statusRow = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Sammlungsstatus' });
  for (const [key, def] of Object.entries(STATUS_FILTERS)) {
    const chip = h('button', { class: 'chip', type: 'button', role: 'radio', 'aria-checked': 'false', text: def.label, dataset: { key } });
    chip.addEventListener('click', () => { state.status = key; emit(); });
    statusRow.append(chip);
  }

  // --- Sortierung ---
  const sortSelect = h('select', { class: 'select', 'aria-label': 'Sortieren nach' },
    Object.entries(SORTS).filter(([k]) => showSetSort || k !== 'sets')
      .map(([k, def]) => h('option', { value: k, text: def.label, selected: state.sort === k })));
  sortSelect.addEventListener('change', () => { state.sort = sortSelect.value; emit(); });
  const dirBtn = h('button', { class: 'btn btn-icon', type: 'button', 'aria-label': 'Sortierrichtung umkehren', text: state.dir === 'desc' ? '↓' : '↑' });
  dirBtn.addEventListener('click', () => { state.dir = state.dir === 'desc' ? 'asc' : 'desc'; dirBtn.textContent = state.dir === 'desc' ? '↓' : '↑'; emit(); });

  // --- Filterblatt ---
  function openSheet() {
    openOverlay({
      kind: 'sheet', label: 'Filter',
      build(panel, api) {
        const body = h('div', { class: 'filter-sheet' });
        const chipGroup = (label, items, key) => h('div', { class: 'fs-group' },
          h('h3', { text: label }),
          h('div', { class: 'chips wrap' }, items.map((it) => {
            const on = state[key].includes(it.key);
            const chip = h('button', { class: ['chip', 'chip-small', on && 'active'], type: 'button', 'aria-pressed': String(on), text: it.label });
            chip.addEventListener('click', () => { const now = toggleIn(key, it.key); chip.classList.toggle('active', now); chip.setAttribute('aria-pressed', String(now)); emit(); });
            return chip;
          })));

        // Farbmodus
        const modeGroup = h('fieldset', { class: 'fs-group field' }, h('legend', { text: 'Farben' }),
          Object.entries(COLOR_MODES).map(([k, label]) => {
            const r = h('input', { type: 'radio', name: 'colorMode', value: k, checked: state.colorMode === k });
            r.addEventListener('change', () => { if (r.checked) { state.colorMode = k; emit(); } });
            return h('label', { class: 'radio' }, r, h('span', { text: label }));
          }));

        // Schlüsselwörter (mit Suche)
        const kwSearch = h('input', { class: 'input', type: 'search', placeholder: 'Schlüsselwort suchen…', 'aria-label': 'Schlüsselwort suchen', maxlength: '40', autocomplete: 'off' });
        const kwList = h('div', { class: 'chips wrap' });
        const renderKeywords = () => {
          const q = sanitizeSearch(kwSearch.value).toLowerCase();
          const stats = keywordStats(groups);
          const known = new Set(stats.map((s) => s.keyword));
          for (const k of state.keywords) if (!known.has(k)) stats.unshift({ keyword: k, count: 0 });
          const shown = stats.filter((s) => state.keywords.includes(s.keyword) || !q || s.keyword.toLowerCase().includes(q) || keywordLabel(s.keyword).toLowerCase().includes(q))
            .sort((a, b) => Number(state.keywords.includes(b.keyword)) - Number(state.keywords.includes(a.keyword)))
            .slice(0, q ? 60 : 40);
          fill(kwList, shown.length ? shown.map((s) => {
            const on = state.keywords.includes(s.keyword);
            const chip = h('button', { class: ['chip', 'chip-small', on && 'active'], type: 'button', 'aria-pressed': String(on), text: `${keywordLabel(s.keyword)}${s.count ? ' · ' + s.count : ''}` });
            chip.addEventListener('click', () => { toggleIn('keywords', s.keyword); emit(); renderKeywords(); });
            return chip;
          }) : h('p', { class: 'muted small', text: groups.length ? 'Keine passenden Schlüsselwörter.' : 'Noch keine Karten geladen.' }));
        };
        kwSearch.addEventListener('input', renderKeywords);
        renderKeywords();

        // Sets (nur im Karten-Modus)
        let setGroup = null;
        if (sets) {
          const setSearch = h('input', { class: 'input', type: 'search', placeholder: 'Set suchen…', 'aria-label': 'Set suchen', maxlength: '40', autocomplete: 'off' });
          const setList = h('div', { class: 'set-checks' });
          const renderSets = () => {
            const q = sanitizeSearch(setSearch.value).toLowerCase();
            const shown = sets.filter((s) => state.sets.includes(s.code) || !q || s.name.toLowerCase().includes(q) || s.code.includes(q))
              .sort((a, b) => Number(state.sets.includes(b.code)) - Number(state.sets.includes(a.code))).slice(0, 60);
            fill(setList, shown.map((s) => {
              const box = h('input', { type: 'checkbox', checked: state.sets.includes(s.code) });
              box.addEventListener('change', () => { toggleIn('sets', s.code); emit(); });
              return h('label', { class: 'check' }, box, h('span', { text: `${s.name} (${s.code.toUpperCase()})` }));
            }));
          };
          setSearch.addEventListener('input', renderSets);
          renderSets();
          setGroup = h('div', { class: 'fs-group' }, h('h3', { text: 'Sets' }), setSearch, setList);
        }

        const reset = h('button', { class: 'btn', type: 'button', text: 'Alle Filter zurücksetzen' });
        reset.addEventListener('click', () => {
          const keep = { text: state.text, sort: state.sort, dir: state.dir, lang: state.lang };
          state = { ...defaultCriteria(), ...keep };
          emit();
          api.close();
        });

        fill(body,
          modeGroup,
          chipGroup('Kartentyp', [...TYPE_CATEGORIES, { key: 'other', label: 'Sonstige' }], 'types'),
          chipGroup('Seltenheit', Object.entries(RARITY_LABEL).map(([key, label]) => ({ key, label })), 'rarities'),
          h('div', { class: 'fs-group' }, h('h3', { text: 'Schlüsselwörter (alle gewählten müssen zutreffen)' }), kwSearch, kwList),
          setGroup);
        panel.append(
          h('div', { class: 'sheet-head' },
            h('h2', { class: 'sheet-title', text: 'Filter' }),
            h('button', { class: 'btn btn-primary', type: 'button', text: 'Fertig', on: { click: () => api.close() } })),
          body,
          h('div', { class: 'sheet-actions' }, reset));
      },
    });
  }

  const el = h('div', { class: 'filter-bar' },
    h('div', { class: 'row search-row' }, search, filterBtn),
    colorRow,
    cmcRow,
    statusRow,
    h('div', { class: 'sort-row' }, h('span', { class: 'muted', text: 'Sortieren:' }), sortSelect, dirBtn),
  );
  refreshBadge();

  return {
    el,
    setGroups(list) { groups = list || []; },
    get criteria() { return { ...state }; },
  };
}

function setPressed(btn, on) {
  btn.classList.toggle('active', on);
  btn.setAttribute('aria-pressed', String(on));
}

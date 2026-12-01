// Filter im Stil von MTG Arena – als Knopf oben rechts. Die Ansicht zeigt standardmäßig ALLE Karten;
// erst über den Knopf öffnet sich das Filterblatt: Suche, Kartentyp (Klickauswahl), Farben, Manawert,
// Seltenheit, Sammlungsstatus, Schlüsselwörter, Sets und Sortierung. Änderungen wirken sofort.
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
 * @param {Array} [o.sets]          Set-Liste für den Set-Filter (Karten-Modus, Deckbau)
 * @param {boolean} [o.showSetSort] Sortierung "Anzahl Sets" anbieten
 * @returns {{ button, summary, setGroups(groups), open(), reset(), criteria }}
 */
export function filterControl({ criteria = defaultCriteria(), onChange, sets = null, showSetSort = false }) {
  let state = clone({ ...defaultCriteria(), ...criteria });
  let groups = [];
  const emit = () => { refresh(); onChange(clone(state)); };
  const toggleIn = (key, value) => {
    const s = new Set(state[key]);
    if (s.has(value)) s.delete(value); else s.add(value);
    state[key] = [...s];
    return s.has(value);
  };

  const badge = h('span', { class: 'filter-count' });
  const button = h('button', { class: 'btn filter-btn', type: 'button', 'aria-label': 'Filter öffnen' },
    h('span', { 'aria-hidden': 'true', text: '⚲' }), h('span', { text: 'Filter' }), badge);
  button.addEventListener('click', () => open());

  const summaryText = h('span');
  const resetLink = h('button', { class: 'link-btn', type: 'button', text: 'Zurücksetzen' });
  resetLink.addEventListener('click', () => reset());
  const summary = h('div', { class: 'filter-summary', role: 'status' }, summaryText, resetLink);

  function refresh() {
    const n = activeFilterCount(state) + (state.text ? 1 : 0);
    badge.textContent = n ? String(n) : '';
    badge.hidden = n === 0;
    summary.hidden = n === 0;
    const parts = [];
    if (state.text) parts.push(`„${state.text}“`);
    if (state.types.length) parts.push(state.types.map((t) => (TYPE_CATEGORIES.find((x) => x.key === t) || { label: 'Sonstige' }).label).join('/'));
    if (state.colors.length) parts.push(state.colors.join(''));
    if (state.cmc.length) parts.push('MW ' + state.cmc.map(cmcLabel).join(','));
    if (state.rarities.length) parts.push(state.rarities.map((r) => RARITY_LABEL[r]).join('/'));
    if (state.status !== 'all') parts.push(STATUS_FILTERS[state.status].label);
    if (state.keywords.length) parts.push(state.keywords.map((k) => keywordLabel(k)).join('+'));
    if (state.sets.length) parts.push(state.sets.map((s) => s.toUpperCase()).join(','));
    summaryText.textContent = 'Filter: ' + parts.join(' · ');
  }

  function reset() {
    state = clone({ ...defaultCriteria(), sort: state.sort, dir: state.dir, lang: state.lang });
    emit();
  }

  function open() {
    return openOverlay({
      kind: 'sheet', label: 'Filter',
      build(panel, api) {
        const body = h('div', { class: 'filter-sheet' });
        const section = (title, ...content) => h('section', { class: 'fs-group' }, h('h3', { text: title }), ...content);
        const pressed = (el, on) => { el.classList.toggle('active', on); el.setAttribute('aria-pressed', String(on)); };
        const chips = (items, key) => h('div', { class: 'chips wrap' }, items.map((it) => {
          const chip = h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', text: it.label });
          pressed(chip, state[key].includes(it.key));
          chip.addEventListener('click', () => { pressed(chip, toggleIn(key, it.key)); emit(); });
          return chip;
        }));

        // Suche
        const search = h('input', { class: 'input search', type: 'search', placeholder: 'Name, Typ oder Text…', 'aria-label': 'Suche', maxlength: '80', autocomplete: 'off', spellcheck: 'false', value: state.text });
        let debounce = null;
        search.addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(() => { state.text = sanitizeSearch(search.value); emit(); }, 200); });

        // Farben
        const colorRow = h('div', { class: 'quick-row wrap', role: 'group', 'aria-label': 'Farben' }, COLOR_CATEGORIES.map((c) => {
          const btn = h('button', { class: 'sym-btn', type: 'button', 'aria-pressed': 'false', 'aria-label': c.label, title: c.label },
            c.key === 'M' ? h('span', { class: 'sym-multi', text: 'M' }) : manaSymbol(c.key, { size: 26, label: c.label }));
          pressed(btn, state.colors.includes(c.key));
          btn.addEventListener('click', () => { pressed(btn, toggleIn('colors', c.key)); emit(); });
          return btn;
        }));
        const modes = h('div', { class: 'chips wrap', role: 'radiogroup', 'aria-label': 'Farbmodus' });
        const renderModes = () => fill(modes, Object.entries(COLOR_MODES).map(([k, label]) => {
          const r = h('button', { class: ['chip', 'chip-small', state.colorMode === k && 'active'], type: 'button', role: 'radio', 'aria-checked': String(state.colorMode === k), text: label, dataset: { mode: k } });
          r.addEventListener('click', () => { state.colorMode = k; renderModes(); emit(); });
          return r;
        }));
        renderModes();

        // Manawert
        const cmcRow = h('div', { class: 'quick-row wrap', role: 'group', 'aria-label': 'Manawert' }, CMC_BUCKETS.map((b) => {
          const btn = h('button', { class: 'cmc-btn', type: 'button', 'aria-pressed': 'false', 'aria-label': `Manawert ${cmcLabel(b)}`, text: cmcLabel(b) });
          pressed(btn, state.cmc.includes(b));
          btn.addEventListener('click', () => { pressed(btn, toggleIn('cmc', b)); emit(); });
          return btn;
        }));

        // Status
        const statusRow = h('div', { class: 'chips wrap', role: 'radiogroup', 'aria-label': 'Sammlungsstatus' });
        const renderStatus = () => fill(statusRow, Object.entries(STATUS_FILTERS).map(([key, def]) => {
          const chip = h('button', { class: ['chip', state.status === key && 'active'], type: 'button', role: 'radio', 'aria-checked': String(state.status === key), text: def.label });
          chip.addEventListener('click', () => { state.status = key; renderStatus(); emit(); });
          return chip;
        }));
        renderStatus();

        // Schlüsselwörter
        const kwSearch = h('input', { class: 'input', type: 'search', placeholder: 'Schlüsselwort suchen…', 'aria-label': 'Schlüsselwort suchen', maxlength: '40', autocomplete: 'off' });
        const kwList = h('div', { class: 'chips wrap' });
        const renderKeywords = () => {
          const q = sanitizeSearch(kwSearch.value).toLowerCase();
          const stats = keywordStats(groups);
          const known = new Set(stats.map((s) => s.keyword));
          for (const k of state.keywords) if (!known.has(k)) stats.unshift({ keyword: k, count: 0 });
          const shown = stats.filter((s) => state.keywords.includes(s.keyword) || !q || s.keyword.toLowerCase().includes(q) || keywordLabel(s.keyword).toLowerCase().includes(q))
            .sort((a, b) => Number(state.keywords.includes(b.keyword)) - Number(state.keywords.includes(a.keyword)))
            .slice(0, q ? 60 : 30);
          fill(kwList, shown.length ? shown.map((s) => {
            const on = state.keywords.includes(s.keyword);
            const chip = h('button', { class: ['chip', 'chip-small', on && 'active'], type: 'button', 'aria-pressed': String(on), text: `${keywordLabel(s.keyword)}${s.count ? ' · ' + s.count : ''}` });
            chip.addEventListener('click', () => { toggleIn('keywords', s.keyword); emit(); renderKeywords(); });
            return chip;
          }) : h('p', { class: 'muted small', text: groups.length ? 'Keine passenden Schlüsselwörter.' : 'Noch keine Karten geladen.' }));
        };
        kwSearch.addEventListener('input', renderKeywords);
        renderKeywords();

        // Sets
        let setSection = null;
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
          setSection = section('Sets', setSearch, setList);
        }

        // Sortierung
        const sortSelect = h('select', { class: 'select', 'aria-label': 'Sortieren nach' },
          Object.entries(SORTS).filter(([k]) => showSetSort || k !== 'sets')
            .map(([k, def]) => h('option', { value: k, text: def.label, selected: state.sort === k })));
        sortSelect.addEventListener('change', () => { state.sort = sortSelect.value; emit(); });
        const dirBtn = h('button', { class: 'btn btn-icon', type: 'button', 'aria-label': 'Sortierrichtung umkehren', text: state.dir === 'desc' ? '↓' : '↑' });
        dirBtn.addEventListener('click', () => { state.dir = state.dir === 'desc' ? 'asc' : 'desc'; dirBtn.textContent = state.dir === 'desc' ? '↓' : '↑'; emit(); });

        const resetBtn = h('button', { class: 'btn', type: 'button', text: 'Alle Filter zurücksetzen' });
        resetBtn.addEventListener('click', () => { reset(); api.close(); });

        fill(body,
          section('Suche', search),
          section('Kartentyp', chips([...TYPE_CATEGORIES, { key: 'other', label: 'Sonstige' }], 'types')),
          section('Farben', colorRow, modes),
          section('Manawert', cmcRow),
          section('Seltenheit', chips(Object.entries(RARITY_LABEL).map(([key, label]) => ({ key, label })), 'rarities')),
          section('Sammlung', statusRow),
          section('Schlüsselwörter (alle gewählten müssen zutreffen)', kwSearch, kwList),
          setSection,
          section('Sortierung', h('div', { class: 'sort-row' }, sortSelect, dirBtn)));
        panel.append(
          h('div', { class: 'sheet-head' },
            h('h2', { class: 'sheet-title', text: 'Filter' }),
            h('button', { class: 'btn btn-primary', type: 'button', text: 'Fertig', on: { click: () => api.close() } })),
          body,
          h('div', { class: 'sheet-actions' }, resetBtn));
      },
    });
  }

  refresh();
  return {
    button,
    summary,
    open,
    reset,
    /** Setzt einzelne Kriterien von außen (z. B. "nur fehlende Karten"). */
    apply(patch) { state = clone({ ...state, ...patch }); emit(); },
    setGroups(list) { groups = list || []; },
    get criteria() { return clone(state); },
  };
}

function clone(c) {
  const out = { ...c };
  for (const k of ARRAY_KEYS) out[k] = [...(c[k] || [])];
  return out;
}

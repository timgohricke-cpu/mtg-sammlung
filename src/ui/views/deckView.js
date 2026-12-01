// Deck-Editor: Karten aus der eigenen Sammlung hinzufügen (mit dem kompletten Filter oben rechts),
// Formatregeln und Bannlisten live prüfen – nicht erlaubte Karten bekommen ein rotes Overlay.
// Speichert automatisch. Export im klassischen Textformat.
import { h, fill } from '../dom.js';
import { openOverlay } from '../components/overlay.js';
import { filterControl } from '../components/filterBar.js';
import { cardGrid, tileState } from '../components/cardGrid.js';
import { binder } from '../components/binder.js';
import { manaCost } from '../components/symbols.js';
import { applyCriteria, defaultCriteria, typeCategory, TYPE_CATEGORIES } from '../../core/filters.js';
import { changeCard, setCommander, qtyIn, deckSize, cleanName } from '../../core/decks.js';
import {
  availableFormats, rulesFor, validateDeck, effectiveLegality, LEGALITY_LABEL, copyLimit, canBeCommander,
  exportDeckText, ZONE_LABEL,
} from '../../core/formats.js';
import { localized } from '../../core/i18n.js';

let rememberedCriteria = { ...defaultCriteria(), sort: 'cmc' };
const BASIC_RE = /\bBasic\b.*\bLand\b/;

export function mount(container, ctx, params) {
  const { repo, toast } = ctx;
  const lang = repo.settings.cardLanguage;
  let deck = null;
  let lookup = new Map();
  let banlist = null;
  let summaries = [];
  let criteria = rememberedCriteria;
  let tab = 'pool';
  let showAll = false;
  let grid = null;
  let validation = null;

  const filter = filterControl({ criteria, sets: repo.visibleSets(), showSetSort: true, onChange: (c) => { criteria = c; rememberedCriteria = c; renderBody(); } });
  ctx.setActions(filter.button);

  const head = h('div', { class: 'deck-head' });
  const tabs = h('div', { class: 'segmented', role: 'tablist' });
  const body = h('div');
  container.append(head, tabs, binder({ title: 'Deck' }, filter.summary, body));

  const save = async () => { deck = await repo.saveDeck(deck); validate(); renderHead(); };
  const change = async (card, zone, delta) => { deck = changeCard(deck, card, zone, delta); await save(); refreshCard(card.identity); };

  function validate() {
    validation = validateDeck(deck, lookup, { banlist, ownedCount: (id) => repo.ownedCopies(id) });
  }

  function legalityOf(card) { return effectiveLegality(card, deck.format, banlist); }

  function renderHead() {
    const rules = rulesFor(deck.format);
    const nameInput = h('input', { class: 'input deck-name', type: 'text', maxlength: '60', value: deck.name, 'aria-label': 'Deckname' });
    nameInput.addEventListener('change', async () => { deck = { ...deck, name: cleanName(nameInput.value) }; await save(); ctx.setTitle(deck.name, '#/decks'); });
    const fmt = h('select', { class: 'select', 'aria-label': 'Format' }, formats.map((f) => h('option', { value: f.key, text: f.label, selected: f.key === deck.format })));
    fmt.addEventListener('change', async () => { deck = { ...deck, format: fmt.value }; await save(); renderBody(); });
    const size = deckSize(deck);
    const problems = h('details', { class: ['deck-problems', validation.ok ? 'ok' : 'bad'] },
      h('summary', { text: validation.ok ? '✓ Deck ist in diesem Format legal' : `✗ ${validation.errors.length} Problem${validation.errors.length === 1 ? '' : 'e'}${validation.warnings.length ? ` · ${validation.warnings.length} Hinweis(e)` : ''}` }),
      h('ul', {}, [...validation.errors.map((e) => h('li', { class: 'error', text: e })), ...validation.warnings.map((w) => h('li', { class: 'warn', text: w }))]));
    fill(head,
      h('div', { class: 'row wrap' }, nameInput, fmt),
      h('p', { class: 'deck-counts' },
        h('strong', { text: `${size}${rules.min ? ' / ' + rules.min : ''}` }), ' Karten',
        rules.sideboard ? ` · Sideboard ${validation.counts.side}/${rules.sideboard}` : '',
        rules.commander ? ` · Commander ${validation.counts.commander}` : ''),
      problems,
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn', type: 'button', text: '⇪ Exportieren', on: { click: () => openExport(ctx, deck, lookup) } }),
        h('a', { class: 'btn btn-primary', href: `#/play/${deck.id}`, text: '▶ Testspiel' }),
        h('button', { class: 'btn btn-danger btn-small', type: 'button', text: 'Löschen', on: { click: remove } })));
  }

  async function remove() {
    const ok = await ctx.confirm({ title: 'Deck löschen?', text: `„${deck.name}“ wird gelöscht. Deine Karten in der Sammlung bleiben erhalten.`, confirmLabel: 'Löschen', danger: true });
    if (!ok) return;
    await repo.deleteDeck(deck.id);
    toast('Deck gelöscht');
    ctx.navigate('#/decks');
  }

  function renderTabs() {
    const total = deck.cards.reduce((s, c) => s + c.qty, 0);
    fill(tabs, [['pool', 'Karten hinzufügen'], ['list', `Deckliste (${total})`]].map(([key, label]) => {
      const b = h('button', { class: ['seg', tab === key && 'active'], type: 'button', role: 'tab', 'aria-selected': String(tab === key), text: label });
      b.addEventListener('click', () => { tab = key; renderTabs(); renderBody(); });
      return b;
    }));
  }

  function poolGroups() {
    return summaries.filter((s) => showAll || repo.ownedCopies(s.identity) > 0 || BASIC_RE.test(s.typeLine || ''));
  }

  function stateOf(g) {
    const st = tileState(g, repo.view(), repo.settings, null, repo.ownView());
    const leg = legalityOf(lookup.get(g.identity) || g);
    st.illegal = leg === 'banned' ? 'Gebannt' : leg === 'not_legal' ? 'Nicht erlaubt' : null;
    st.deckQty = qtyIn(deck, g.identity);
    return st;
  }

  function refreshCard(identity) {
    renderTabs();
    if (tab === 'pool' && grid) grid.update(identity); else renderBody();
  }

  function renderBody() {
    if (grid) { grid.destroy(); grid = null; }
    if (tab === 'pool') {
      const toggle = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: showAll, on: { change: (e) => { showAll = e.target.checked; renderBody(); } } }),
        h('span', { text: 'Auch Karten zeigen, die ich nicht habe' }));
      const list = applyCriteria(poolGroups(), { ...criteria, lang }, repo.view());
      grid = cardGrid({ groups: list, stateOf, onOpen: (g) => openDeckCard(g) });
      fill(body, toggle, h('p', { class: 'muted count-line', text: `${list.length} Karten · Tippen zum Hinzufügen` }), grid.el);
      return;
    }
    // Deckliste
    const sections = [];
    for (const zone of ['commander', 'main', 'side']) {
      const cards = deck.cards.filter((c) => c.zone === zone);
      if (!cards.length) continue;
      const groups = new Map();
      for (const c of cards) {
        const card = lookup.get(c.identity) || { name: c.name, typeLine: '', cmc: 0 };
        const t = zone === 'main' ? typeCategory(card) : zone;
        if (!groups.has(t)) groups.set(t, []);
        groups.get(t).push({ entry: c, card });
      }
      const typeLabel = (t) => (TYPE_CATEGORIES.find((x) => x.key === t) || { label: t === 'other' ? 'Sonstige' : ZONE_LABEL[t] || t }).label;
      sections.push(h('section', { class: 'deck-zone' },
        h('h3', { text: `${ZONE_LABEL[zone]} (${cards.reduce((s, c) => s + c.qty, 0)})` }),
        [...groups.entries()].map(([t, items]) => h('div', { class: 'deck-type' },
          zone === 'main' ? h('h4', { text: `${typeLabel(t)} (${items.reduce((s, i) => s + i.entry.qty, 0)})` }) : null,
          items.sort((a, b) => (a.card.cmc || 0) - (b.card.cmc || 0) || a.card.name.localeCompare(b.card.name))
            .map(({ entry, card }) => deckLine(entry, card))))));
    }
    fill(body, sections.length ? sections : h('p', { class: 'empty', text: 'Noch keine Karten im Deck. Wechsle zu „Karten hinzufügen“.' }));
  }

  function deckLine(entry, card) {
    const status = validation.cardStatus.get(entry.identity);
    const bad = status && status.problems.length;
    const minus = h('button', { class: 'btn btn-icon btn-small', type: 'button', 'aria-label': `${card.name} entfernen`, text: '−' });
    const plus = h('button', { class: 'btn btn-icon btn-small', type: 'button', 'aria-label': `${card.name} hinzufügen`, text: '+' });
    minus.addEventListener('click', () => change(card, entry.zone, -1));
    plus.addEventListener('click', () => change(card, entry.zone, 1));
    return h('div', { class: ['deck-line', bad && 'illegal'] },
      h('span', { class: 'qty', text: `${entry.qty}×` }),
      h('div', { class: 'deck-card-main' },
        h('button', { class: 'link-btn deck-card-name', type: 'button', text: localized(card.standard || card, lang).name, on: { click: () => openDeckCard(card) } }),
        bad ? h('span', { class: 'problem', text: status.problems.join(', ') }) : null),
      card.manaCost ? manaCost(card.manaCost, 14) : h('span'),
      h('div', { class: 'stepper' }, minus, plus));
  }

  /** Blatt für eine Karte: Anzahl im Hauptdeck/Sideboard, Commander, Legalität, Besitz. */
  function openDeckCard(g) {
    const card = lookup.get(g.identity) || g;
    const L = localized(card.standard || card, lang);
    openOverlay({
      kind: 'sheet', label: L.name,
      build(panel, api) {
        const content = h('div');
        const render = () => {
          const leg = legalityOf(card);
          const limit = copyLimit(card, deck.format, leg);
          const owned = repo.ownedCopies(card.identity);
          const rules = rulesFor(deck.format);
          const zoneRow = (zone) => h('div', { class: 'zone-row' },
            h('span', { text: ZONE_LABEL[zone] }),
            h('div', { class: 'stepper' },
              h('button', { class: 'btn btn-icon', type: 'button', 'aria-label': `${ZONE_LABEL[zone]}: eine weniger`, text: '−', disabled: qtyIn(deck, card.identity, zone) === 0, on: { click: async () => { await change(card, zone, -1); render(); } } }),
              h('output', { class: 'count', text: String(qtyIn(deck, card.identity, zone)) }),
              h('button', { class: 'btn btn-icon btn-primary', type: 'button', 'aria-label': `${ZONE_LABEL[zone]}: eine mehr`, text: '+', on: { click: async () => { await change(card, zone, 1); render(); } } })));
          fill(content,
            h('div', { class: 'deck-card-sheet' },
              h('div', { class: ['sheet-img-wrap', (leg === 'banned' || leg === 'not_legal') && 'illegal'] },
                L.img ? h('img', { class: 'sheet-img', src: L.img.n, alt: L.name, referrerpolicy: 'no-referrer' }) : null,
                (leg === 'banned' || leg === 'not_legal') ? h('div', { class: 'illegal-overlay', text: LEGALITY_LABEL[leg] }) : null),
              h('div', {},
                h('p', { class: 'type-line' }, manaCost(card.manaCost), h('span', { text: L.typeLine })),
                h('p', { class: ['legality', `leg-${leg}`], text: `${rules.label}: ${LEGALITY_LABEL[leg]}` }),
                h('p', { class: 'small', text: `In deiner Sammlung: ${owned}×${limit !== null ? ` · erlaubt im Deck: ${limit}` : ''}` }),
                zoneRow('main'),
                rules.sideboard ? zoneRow('side') : null,
                rules.commander && canBeCommander(card, deck.format)
                  ? h('button', { class: 'btn', type: 'button', text: qtyIn(deck, card.identity, 'commander') ? '★ Ist Commander' : '★ Als Commander setzen', on: { click: async () => { deck = setCommander(deck, card); await save(); refreshCard(card.identity); render(); } } })
                  : null)));
        };
        render();
        panel.append(
          h('div', { class: 'sheet-head' },
            h('h2', { class: 'sheet-title', text: L.name }),
            h('button', { class: 'btn btn-primary', type: 'button', text: 'Fertig', on: { click: () => api.close() } })),
          content);
      },
    });
  }

  let formats = [];
  (async () => {
    deck = await repo.getDeck(params.id);
    if (!deck) { toast('Deck nicht gefunden', { type: 'error' }); ctx.navigate('#/decks'); return; }
    ctx.setTitle(deck.name, '#/decks');
    [summaries, banlist, formats] = await Promise.all([repo.getAllSummaries(), repo.getBanlist(), repo.knownFormats().then(availableFormats)]);
    lookup = await repo.cardLookup();
    filter.setGroups(summaries);
    validate();
    renderHead();
    renderTabs();
    renderBody();
    if (!summaries.length) toast('Lade zuerst Sets (unter „Sets“), damit deine Karten hier erscheinen.', { duration: 6000 });
  })().catch((err) => toast(err.message, { type: 'error' }));

  return () => { if (grid) grid.destroy(); };
}

/** Export-Dialog: klassisches Textformat zum Kopieren oder als .txt-Datei. */
export function openExport(ctx, deck, lookup) {
  const text = exportDeckText(deck, lookup);
  return openOverlay({
    kind: 'dialog', label: 'Deck exportieren',
    build(panel, api) {
      const area = h('textarea', { class: 'input textarea mono', rows: '12', readonly: true, 'aria-label': 'Deckliste' });
      area.value = text;
      const copy = h('button', { class: 'btn btn-primary', type: 'button', text: 'Kopieren' });
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(text); ctx.toast('Deckliste kopiert'); } catch { area.select(); ctx.toast('Bitte manuell kopieren (Text ist markiert).'); }
      });
      const file = h('button', { class: 'btn', type: 'button', text: 'Als .txt speichern' });
      file.addEventListener('click', () => {
        const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `${deck.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'deck'}.txt`;
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      });
      panel.append(
        h('h2', { class: 'dialog-title', text: `Export: ${deck.name}` }),
        h('p', { class: 'muted small', text: 'Klassisches Format („4 Kartenname“, englische Namen) – passt für MTGO, Arena, Moxfield, Archidekt u. a.' }),
        area,
        h('div', { class: 'dialog-actions' }, h('button', { class: 'btn', type: 'button', text: 'Schließen', on: { click: () => api.close() } }), file, copy));
    },
  });
}

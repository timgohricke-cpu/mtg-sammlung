// Deckliste: alle gespeicherten Decks, neues Deck anlegen, Deck aus Text importieren.
import { h, fill } from '../dom.js';
import { openOverlay } from '../components/overlay.js';
import { newDeck, deckSize, cleanName } from '../../core/decks.js';
import { availableFormats, rulesFor, validateDeck, parseDeckText } from '../../core/formats.js';

export function mount(container, ctx) {
  const { repo, bus, toast } = ctx;
  ctx.setTitle('Decks');
  container.classList.add('binder-page');
  const list = h('div', { class: 'deck-list', role: 'list' });
  const newBtn = h('button', { class: 'btn btn-primary', type: 'button', text: '+ Neues Deck' });
  const importBtn = h('button', { class: 'btn', type: 'button', text: 'Aus Text importieren' });
  ctx.setActions(newBtn);
  container.append(
    h('p', { class: 'muted small', text: 'Baue Decks aus deinen Karten. Die Regeln und Bannlisten der Formate werden geprüft; nicht erlaubte Karten sind rot markiert.' }),
    h('div', { class: 'row wrap' }, importBtn),
    list);

  newBtn.addEventListener('click', () => deckDialog(ctx, { title: 'Neues Deck', withText: false }));
  importBtn.addEventListener('click', () => deckDialog(ctx, { title: 'Deck importieren', withText: true }));

  async function render() {
    const decks = await repo.listDecks();
    if (!decks.length) { fill(list, h('p', { class: 'empty', text: 'Noch keine Decks. Tippe oben rechts auf „+ Neues Deck“.' })); return; }
    const lookup = await repo.cardLookup();
    const banlist = await repo.getBanlist();
    fill(list, decks.map((d) => {
      const v = validateDeck(d, lookup, { banlist, ownedCount: (id) => repo.ownedCopies(id) });
      const rules = rulesFor(d.format);
      return h('div', { class: ['deck-row', v.ok ? 'valid' : 'invalid'], role: 'listitem' },
        h('a', { class: 'deck-main', href: `#/deck/${d.id}` },
          h('strong', { text: d.name }),
          h('span', { class: 'muted small', text: `${rules.label} · ${deckSize(d)}${rules.min ? ' / ' + rules.min : ''} Karten` }),
          h('span', { class: ['deck-status', v.ok ? 'ok' : 'bad'], text: v.ok ? '✓ Turnierlegal' : `✗ ${v.errors.length} Problem${v.errors.length === 1 ? '' : 'e'}` })),
        h('a', { class: 'btn btn-small', href: `#/play/${d.id}`, text: '▶ Testen' }));
    }));
  }

  const off = bus.on('decks', render);
  render().catch((err) => toast(err.message, { type: 'error' }));
  return () => off();
}

/** Dialog: Name + Format, optional Decktext zum Importieren. */
export function deckDialog(ctx, { title, withText }) {
  const { repo, toast } = ctx;
  return openOverlay({
    kind: 'dialog', label: title,
    async build(panel, api) {
      const name = h('input', { class: 'input', type: 'text', maxlength: '60', placeholder: 'Deckname', 'aria-label': 'Deckname', autocomplete: 'off' });
      const formats = availableFormats(await repo.knownFormats());
      const format = h('select', { class: 'select', 'aria-label': 'Format' }, formats.map((f) => h('option', { value: f.key, text: f.label })));
      const text = withText ? h('textarea', { class: 'input textarea', rows: '8', maxlength: '20000', placeholder: '4 Lightning Bolt\n4 Counterspell\n…\n\nSideboard\n2 Duress', 'aria-label': 'Deckliste' }) : null;
      const create = h('button', { class: 'btn btn-primary', type: 'button', text: 'Anlegen' });
      create.addEventListener('click', async () => {
        let deck = newDeck({ name: cleanName(name.value), format: format.value, now: Date.now() });
        if (text) {
          create.disabled = true; create.textContent = 'Suche Karten…';
          const names = new Map();
          for (const line of text.value.split(/\r?\n/)) {
            const m = /^(?:SB:\s*)?\d{1,3}x?\s+(.+?)(?:\s+\([A-Za-z0-9]{2,8}\)\s*[\w★-]*)?$/.exec(line.trim());
            if (m && !names.has(m[1].toLowerCase())) names.set(m[1].toLowerCase(), await repo.findCardByName(m[1]).catch(() => null));
          }
          const { cards, unknown } = parseDeckText(text.value, (n) => names.get(n.toLowerCase()) || null);
          deck = { ...deck, cards };
          if (unknown.length) toast(`Nicht gefunden: ${unknown.slice(0, 5).join(', ')}${unknown.length > 5 ? ' …' : ''}`, { type: 'error', duration: 7000 });
        }
        const saved = await repo.saveDeck(deck);
        api.close();
        ctx.navigate(`#/deck/${saved.id}`);
      });
      panel.append(
        h('h2', { class: 'dialog-title', text: title }),
        h('label', { class: 'field' }, h('span', { text: 'Name' }), name),
        h('label', { class: 'field' }, h('span', { text: 'Format' }), format),
        text ? h('label', { class: 'field' }, h('span', { text: 'Deckliste (klassisches Format)' }), text) : h('span'),
        h('div', { class: 'dialog-actions' },
          h('button', { class: 'btn', type: 'button', text: 'Abbrechen', on: { click: () => api.close() } }), create));
      name.focus();
    },
  });
}

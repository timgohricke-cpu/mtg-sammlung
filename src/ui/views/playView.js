// Testmodus: das eigene Deck gegen einen festen Gegner (je Farbe einer) spielen.
// Der Gegner spielt immer dieselbe Abfolge aus Ländern und Kreaturen und greift an – ohne zielende Zauber.
// Effekte eigener Nicht-Kreatur-Zauber führst du über die Handwerkzeuge aus.
import { h, fill } from '../dom.js';
import { OPPONENTS } from '../../core/opponents.js';
import {
  createGame, toGameCard, playCard, canPlay, canAttack, declareAttack, endTurn, assignBlocks, canBlock,
  manualDamage, manualGainLife, manualDraw, manualDestroy,
} from '../../core/game.js';
import { localized } from '../../core/i18n.js';
import { manaSymbol } from '../components/symbols.js';
import { clampInt } from '../../core/security.js';

const KW_DE = { Flying: 'Fliegend', Reach: 'Reichweite', Haste: 'Eile', Vigilance: 'Wachsamkeit', Defender: 'Verteidiger', Deathtouch: 'Todesberührung', Lifelink: 'Lebensverknüpfung', Trample: 'Trampelschaden' };

export function mount(container, ctx, params) {
  const { repo, toast } = ctx;
  const lang = repo.settings.cardLanguage;
  let deck = null;
  let deckCards = [];
  let state = null;
  let selectedAttackers = new Set();
  let blocks = {};
  let pendingBlockAttacker = null;
  let destroyMode = false;
  const oppImages = new Map();
  const root = h('div', { class: 'play' });
  container.append(root);

  async function setup() {
    deck = await repo.getDeck(params.id);
    if (!deck) { toast('Deck nicht gefunden', { type: 'error' }); ctx.navigate('#/decks'); return; }
    ctx.setTitle(`Test: ${deck.name}`, `#/deck/${deck.id}`);
    const lookup = await repo.cardLookup();
    deckCards = [];
    for (const c of deck.cards.filter((x) => x.zone === 'main' || x.zone === 'commander')) {
      const card = lookup.get(c.identity);
      if (!card) continue;
      const L = localized(card.standard || card, lang);
      for (let i = 0; i < c.qty; i++) deckCards.push(toGameCard({ ...card, name: L.name, img: L.img ? L.img.s : null }));
    }
    renderStart();
  }

  function renderStart() {
    const seed = h('input', { class: 'input input-narrow', type: 'number', min: '1', max: '999999', value: String(1 + Math.floor(Math.random() * 99999)), 'aria-label': 'Seed' });
    fill(root,
      h('p', { text: `Dein Deck: ${deckCards.length} Karten.` }),
      deckCards.length < 20 ? h('p', { class: 'warn', text: 'Tipp: Für ein sinnvolles Testspiel sollte das Deck mindestens 20 Karten haben.' }) : null,
      h('h3', { text: 'Gegner wählen' }),
      h('div', { class: 'opp-choices' }, Object.entries(OPPONENTS).map(([key, o]) => h('button', {
        class: ['opp-choice', `opp-${key}`], type: 'button', disabled: deckCards.length < 7,
        on: { click: () => start(key, clampInt(seed.value, 1, 999999)) },
      }, manaSymbol(key, { size: 30 }), h('span', { text: o.label })))),
      h('label', { class: 'field row' }, h('span', { text: 'Mischung (Seed) – gleicher Seed = gleiche Kartenreihenfolge:' }), seed),
      h('p', { class: 'muted small', text: 'Der Gegner mischt nie und spielt immer dieselbe Abfolge: ein Land pro Zug, Kreaturen sobald bezahlbar, Angriff mit allem, was nicht sicher von dir geblockt und getötet wird. Er blockt nur, wenn sein Blocker überlebt – oder wenn der Schaden sonst tödlich wäre. Er benutzt keine zielenden Zauber.' }));
  }

  function start(opp, seed) {
    state = createGame({ deck: deckCards, opponent: opp, seed });
    lastSetup = { opp, seed };
    selectedAttackers = new Set(); blocks = {}; pendingBlockAttacker = null; destroyMode = false;
    loadOpponentImages(opp);
    render();
  }
  let lastSetup = null;

  async function loadOpponentImages(opp) {
    const names = [...new Set([OPPONENTS[opp].land.name, ...OPPONENTS[opp].creatures.map((c) => c.name)])];
    for (const n of names) {
      if (oppImages.has(n)) continue;
      try {
        const card = await repo.findCardByName(n);
        if (card && card.img) { oppImages.set(n, card.img.s); render(); }
      } catch { /* offline: ohne Bild */ }
    }
  }

  function cardEl(c, { onClick, selected = false, attacking = false, small = false } = {}) {
    const img = c.owner === 'opp' ? oppImages.get(c.name) : c.img;
    const kws = (c.keywords || []).map((k) => KW_DE[k] || k).join(', ');
    const el = h('button', {
      class: ['gcard', c.tapped && 'tapped', c.sick && c.type === 'creature' && 'sick', selected && 'selected', attacking && 'attacking', small && 'small', c.type],
      type: 'button', 'aria-label': `${c.name}${c.type === 'creature' ? ` ${c.power}/${c.toughness}` : ''}${c.tapped ? ', getappt' : ''}`,
    },
    img ? h('img', { src: img, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : h('span', { class: 'gcard-name', text: c.name }),
    c.type === 'creature' ? h('span', { class: 'pt', text: `${c.power}/${c.toughness - c.damage}` }) : null,
    kws ? h('span', { class: 'kw', text: kws }) : null);
    if (onClick) el.addEventListener('click', onClick); else el.disabled = true;
    return el;
  }

  function landSummary(who) {
    const lands = state[who].battlefield.filter((c) => c.type === 'land');
    const untapped = lands.filter((c) => !c.tapped).length;
    const colors = {};
    for (const l of lands) for (const p of l.produces) colors[p] = (colors[p] || 0) + 1;
    return h('div', { class: 'land-summary' },
      h('span', { text: `Länder: ${untapped}/${lands.length} frei` }),
      Object.entries(colors).map(([k, n]) => h('span', { class: 'land-color' }, manaSymbol(k, { size: 14 }), `×${n}`)));
  }

  function render() {
    if (!state) return;
    const step = state.step;
    const oppAttackers = state.opp.battlefield.filter((c) => c.attacking);

    const oppCreatures = state.opp.battlefield.filter((c) => c.type !== 'land').map((c) => cardEl(c, {
      attacking: c.attacking, selected: pendingBlockAttacker === c.uid,
      onClick: destroyMode ? () => { manualDestroy(state, c.uid); destroyMode = false; render(); }
        : step === 'block' && c.attacking ? () => { pendingBlockAttacker = c.uid; render(); } : null,
    }));
    const myCreatures = state.player.battlefield.filter((c) => c.type !== 'land').map((c) => {
      const blocking = Object.entries(blocks).find(([, b]) => b === c.uid);
      return cardEl(c, {
        selected: selectedAttackers.has(c.uid) || !!blocking,
        onClick: destroyMode ? () => { manualDestroy(state, c.uid); destroyMode = false; render(); }
          : step === 'main' && canAttack(c) ? () => { if (selectedAttackers.has(c.uid)) selectedAttackers.delete(c.uid); else selectedAttackers.add(c.uid); render(); }
          : step === 'block' ? () => {
            if (!pendingBlockAttacker) { toast('Tippe zuerst einen angreifenden Gegner an.'); return; }
            const a = state.opp.battlefield.find((x) => x.uid === pendingBlockAttacker);
            if (!canBlock(c, a)) { toast(`${c.name} kann ${a.name} nicht blocken.`); return; }
            for (const [k, v] of Object.entries(blocks)) if (v === c.uid) delete blocks[k];
            blocks[pendingBlockAttacker] = c.uid; pendingBlockAttacker = null; render();
          } : null,
      });
    });
    const hand = state.player.hand.map((c) => cardEl(c, {
      selected: canPlay(state, c.uid),
      onClick: () => {
        if (!canPlay(state, c.uid)) { toast(c.type === 'land' ? 'Du hast diesen Zug schon ein Land gespielt.' : 'Nicht genug passendes Mana (oder gerade nicht dein Zug).'); return; }
        playCard(state, c.uid);
        if (c.type === 'other') toast('Zauber gewirkt – Effekte bitte über „Werkzeuge“ ausführen.', { duration: 4500 });
        render();
      },
    }));

    const actions = h('div', { class: 'play-actions' });
    if (step === 'main') {
      actions.append(
        h('button', { class: 'btn btn-primary', type: 'button', text: `⚔ Angreifen (${selectedAttackers.size})`, disabled: selectedAttackers.size === 0, on: { click: () => { declareAttack(state, [...selectedAttackers]); selectedAttackers = new Set(); render(); } } }),
        h('button', { class: 'btn', type: 'button', text: 'Zug beenden', on: { click: () => { endTurn(state); blocks = {}; render(); } } }));
    } else if (step === 'main2') {
      actions.append(h('button', { class: 'btn btn-primary', type: 'button', text: 'Zug beenden', on: { click: () => { endTurn(state); blocks = {}; render(); } } }));
    } else if (step === 'block') {
      actions.append(
        h('p', { class: 'hint', text: `Gegner greift an mit ${oppAttackers.map((a) => `${a.name} (${a.power}/${a.toughness})`).join(', ')}. Tippe einen Angreifer und dann deinen Blocker an.` }),
        h('p', { class: 'small', text: Object.keys(blocks).length ? 'Blocks: ' + Object.entries(blocks).map(([a, b]) => `${state.player.battlefield.find((c) => c.uid === b).name} → ${state.opp.battlefield.find((c) => c.uid === a).name}`).join(', ') : 'Noch keine Blocker gewählt.' }),
        h('button', { class: 'btn btn-primary', type: 'button', text: 'Blocken bestätigen', on: { click: () => { assignBlocks(state, blocks); blocks = {}; render(); } } }));
    } else if (step === 'over') {
      const text = state.winner === 'player' ? '🏆 Gewonnen!' : state.winner === 'opp' ? 'Verloren.' : 'Unentschieden.';
      actions.append(
        h('p', { class: 'result', text: `${text} (Zug ${state.turn})` }),
        h('button', { class: 'btn btn-primary', type: 'button', text: 'Nochmal (gleiche Mischung)', on: { click: () => start(lastSetup.opp, lastSetup.seed) } }),
        h('button', { class: 'btn', type: 'button', text: 'Neues Spiel', on: { click: () => { state = null; renderStart(); } } }));
    }

    const dmg = h('input', { class: 'input input-narrow', type: 'number', min: '1', max: '99', value: '3', 'aria-label': 'Menge' });
    const tools = h('details', { class: 'tools' },
      h('summary', { text: '🛠 Werkzeuge (Effekte von Zaubern)' }),
      h('div', { class: 'row wrap' }, h('span', { text: 'Menge:' }), dmg,
        h('button', { class: 'btn btn-small', type: 'button', text: 'Schaden an Gegner', on: { click: () => { manualDamage(state, 'opp', clampInt(dmg.value, 0, 99)); render(); } } }),
        h('button', { class: 'btn btn-small', type: 'button', text: 'Leben +', on: { click: () => { manualGainLife(state, clampInt(dmg.value, 0, 99)); render(); } } }),
        h('button', { class: 'btn btn-small', type: 'button', text: 'Karte ziehen', on: { click: () => { manualDraw(state); render(); } } }),
        h('button', { class: ['btn', 'btn-small', destroyMode && 'btn-danger'], type: 'button', text: destroyMode ? 'Kreatur antippen…' : 'Kreatur zerstören', on: { click: () => { destroyMode = !destroyMode; render(); } } })));
    if (state.winner) tools.hidden = true;

    const opp = OPPONENTS[state.opponent];
    fill(root,
      h('div', { class: ['player-bar', 'opp-bar', `opp-${state.opponent}`] },
        manaSymbol(state.opponent, { size: 20 }),
        h('strong', { text: opp.label }),
        h('span', { class: 'life', text: `♥ ${state.life.opp}` }),
        h('span', { class: 'muted small', text: `Hand ${state.opp.hand.length} · Bibliothek ${state.opp.library.length}` })),
      landSummary('opp'),
      h('div', { class: 'battlefield opp-field' }, oppCreatures.length ? oppCreatures : h('span', { class: 'muted small', text: 'Keine Kreaturen' })),
      h('div', { class: 'turn-info', text: `Zug ${state.turn} · ${state.active === 'player' ? 'Dein Zug' : 'Gegner'} · ${({ main: 'Hauptphase', main2: 'Nach dem Kampf', block: 'Blocken', over: 'Spielende' })[step] || step}` }),
      h('div', { class: 'battlefield my-field' }, myCreatures.length ? myCreatures : h('span', { class: 'muted small', text: 'Keine Kreaturen/Permanente' })),
      landSummary('player'),
      h('div', { class: 'player-bar' },
        h('strong', { text: 'Du' }),
        h('span', { class: 'life', text: `♥ ${state.life.player}` }),
        h('span', { class: 'muted small', text: `Bibliothek ${state.player.library.length} · Friedhof ${state.player.graveyard.length}` })),
      actions,
      h('h3', { text: `Hand (${state.player.hand.length})` }),
      h('div', { class: 'hand' }, hand),
      tools,
      h('details', { class: 'game-log' }, h('summary', { text: 'Spielverlauf' }),
        h('ol', { reversed: true }, state.log.slice(-40).reverse().map((l) => h('li', { text: l })))));
  }

  setup().catch((err) => toast(err.message, { type: 'error' }));
  return () => {};
}

// Vereinfachte, deterministische Spiel-Engine für den Testmodus.
// Abgebildet: Ziehen, ein Land pro Zug, Mana mit Farben (Länder und Mana-Kreaturen), Kreaturen mit
// Einsatzverzögerung, Angriff/Blocken (ein Blocker je Angreifer), Fliegend, Reichweite, Eile, Wachsamkeit,
// Verteidiger, Todesberührung, Lebensverknüpfung, Trampelschaden, "kann nicht blocken".
// Nicht abgebildet: Kartentexte von Nicht-Kreatur-Zaubern – die führt der Spieler über die Handwerkzeuge aus
// (Schaden, Leben, Karte ziehen, Kreatur zerstören). Gleicher Seed + gleiche Aktionen = gleiches Spiel.
import { opponentLibrary, OPPONENTS } from './opponents.js';

export const STARTING_LIFE = 20;
export const MAX_TURNS = 60;

/** Deterministischer Zufall (mulberry32). */
export function rng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(list, seed) {
  const r = rng(seed);
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** "{2}{U}{U}" → { generic: 2, pips: [['U'], ['U']] }. Hybrid {W/U} = eine der Farben; {X} = 0. */
export function parseCost(cost) {
  const out = { generic: 0, pips: [] };
  for (const m of String(cost || '').matchAll(/\{([^}]+)\}/g)) {
    const s = m[1].toUpperCase();
    if (/^\d+$/.test(s)) out.generic += Number(s);
    else if (s === 'X' || s === 'Y' || s === 'Z') continue;
    else if (/^[WUBRGC]$/.test(s)) out.pips.push([s]);
    else if (/^[WUBRG]\/[WUBRG]$/.test(s)) out.pips.push(s.split('/'));
    else if (/^2\/[WUBRG]$/.test(s)) out.pips.push([s[2]]);
    else if (/^[WUBRG]\/P$/.test(s)) out.pips.push([s[0]]);
    else out.generic += 1; // z. B. {S} (Schnee)
  }
  return out;
}

const has = (card, kw) => (card.keywords || []).includes(kw);

/** Karte aus Deckdaten (Zusammenfassung) in eine Spielkarte umwandeln. */
export function toGameCard(spec) {
  const tl = spec.typeLine || '';
  const type = spec.type || (/\bLand\b/.test(tl) ? 'land' : /\bCreature\b/.test(tl) ? 'creature' : 'other');
  const num = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; };
  return {
    name: spec.name, identity: spec.identity || null, img: spec.img || null, typeLine: tl,
    cost: spec.cost ?? spec.manaCost ?? '', cmc: spec.cmc || 0, type,
    power: num(spec.power), toughness: num(spec.toughness),
    keywords: [...(spec.keywords || [])], produces: [...(spec.produces || spec.producedMana || [])],
    cantBlock: !!spec.cantBlock,
  };
}

function instance(state, card, owner) {
  state.nextUid++;
  return { ...card, uid: `${owner === 'player' ? 'p' : 'o'}${state.nextUid}`, owner, tapped: false, sick: true, damage: 0 };
}

function log(state, text) { state.log.push(`Zug ${state.turn}: ${text}`); }

/**
 * Neues Spiel.
 * @param {object} o
 * @param {Array} o.deck     Spielkarten (toGameCard) inkl. Mehrfachen, nur Hauptdeck
 * @param {string} o.opponent  'W'|'U'|'B'|'R'|'G'
 * @param {number} o.seed
 */
export function createGame({ deck, opponent, seed = 1 }) {
  if (!OPPONENTS[opponent]) throw new RangeError('Unbekannter Gegner');
  const state = {
    seed, opponent, turn: 1, active: 'player', step: 'main', winner: null, nextUid: 0, log: [],
    life: { player: STARTING_LIFE, opp: STARTING_LIFE },
    player: { library: [], hand: [], battlefield: [], graveyard: [], landsPlayed: 0 },
    opp: { library: [], hand: [], battlefield: [], graveyard: [], landsPlayed: 0 },
    pendingAttack: null,
  };
  state.player.library = shuffle(deck, seed).map((c) => instance(state, c, 'player'));
  state.opp.library = opponentLibrary(opponent).map((c) => instance(state, toGameCard(c), 'opp'));
  for (let i = 0; i < 7; i++) { draw(state, 'player', true); draw(state, 'opp', true); }
  log(state, `Spiel gegen ${OPPONENTS[opponent].label} (Seed ${seed}). Du beginnst.`);
  return state;
}

function draw(state, who, silent = false) {
  const z = state[who];
  if (z.library.length === 0) { lose(state, who, 'kann keine Karte mehr ziehen'); return null; }
  const card = z.library.shift();
  z.hand.push(card);
  if (!silent && who === 'player') log(state, `Du ziehst ${card.name}.`);
  return card;
}

function lose(state, who, why) {
  if (state.winner) return;
  state.winner = who === 'player' ? 'opp' : 'player';
  state.step = 'over';
  log(state, `${who === 'player' ? 'Du verlierst' : 'Der Gegner verliert'} – ${why}.`);
}

function checkLife(state) {
  if (state.life.player <= 0) lose(state, 'player', 'Lebenspunkte auf 0');
  else if (state.life.opp <= 0) lose(state, 'opp', 'Lebenspunkte auf 0');
}

// ---------------- Mana ----------------

function sources(state, who) {
  return state[who].battlefield.filter((c) => !c.tapped && c.produces.length &&
    (c.type === 'land' || (c.type === 'creature' && (!c.sick || has(c, 'Haste')))));
}

/** Findet eine Bezahlung (Liste von Quellen-UIDs) oder null. Farbige Symbole zuerst, mit Backtracking. */
export function payPlan(srcs, cost) {
  const { generic, pips } = parseCost(cost);
  if (pips.length + generic > srcs.length) return null;
  const order = [...pips].sort((a, b) => a.length - b.length);
  const used = new Set();
  const pick = [];
  const solve = (i) => {
    if (i === order.length) return true;
    const options = srcs.filter((s) => !used.has(s.uid) && s.produces.some((p) => order[i].includes(p)))
      .sort((a, b) => a.produces.length - b.produces.length);
    for (const s of options) {
      used.add(s.uid); pick.push(s.uid);
      if (solve(i + 1)) return true;
      used.delete(s.uid); pick.pop();
    }
    return false;
  };
  if (!solve(0)) return null;
  const rest = srcs.filter((s) => !used.has(s.uid)).sort((a, b) => a.produces.length - b.produces.length);
  if (rest.length < generic) return null;
  return [...pick, ...rest.slice(0, generic).map((s) => s.uid)];
}

export function canPlay(state, uid, who = 'player') {
  if (state.winner || state.active !== who || !['main', 'main2'].includes(state.step)) return false;
  const card = state[who].hand.find((c) => c.uid === uid);
  if (!card) return false;
  if (card.type === 'land') return state[who].landsPlayed < 1;
  return payPlan(sources(state, who), card.cost) !== null;
}

/** Karte aus der Hand spielen (Land legen oder Zauber bezahlen). */
export function playCard(state, uid, who = 'player') {
  if (!canPlay(state, uid, who)) return false;
  const z = state[who];
  const card = z.hand.find((c) => c.uid === uid);
  z.hand = z.hand.filter((c) => c.uid !== uid);
  const [plays, casts] = who === 'player' ? ['Du spielst', 'Du wirkst'] : ['Gegner spielt', 'Gegner wirkt'];
  if (card.type === 'land') {
    z.landsPlayed++;
    card.sick = false;
    z.battlefield.push(card);
    log(state, `${plays} ${card.name}.`);
    return true;
  }
  const plan = payPlan(sources(state, who), card.cost);
  for (const sid of plan) z.battlefield.find((c) => c.uid === sid).tapped = true;
  if (card.type === 'creature' || (card.type === 'other' && /Artifact|Enchantment|Planeswalker|Battle/.test(card.typeLine || ''))) {
    card.sick = true;
    z.battlefield.push(card);
  } else {
    z.graveyard.push(card);
  }
  log(state, `${casts} ${card.name}${card.type === 'creature' ? ` (${card.power}/${card.toughness})` : ''}.`);
  return true;
}

// ---------------- Kampf ----------------

export function canAttack(c) {
  return c.type === 'creature' && !c.tapped && (!c.sick || has(c, 'Haste')) && !has(c, 'Defender') && c.power >= 0;
}

export function canBlock(blocker, attacker) {
  if (blocker.type !== 'creature' || blocker.tapped || blocker.cantBlock) return false;
  if (has(attacker, 'Flying') && !has(blocker, 'Flying') && !has(blocker, 'Reach')) return false;
  return true;
}

const lethalTo = (source, target) => source.power > 0 && (has(source, 'Deathtouch') || source.power >= target.toughness - target.damage);

function resolveCombat(state, attackerSide, blocks) {
  const defender = attackerSide === 'player' ? 'opp' : 'player';
  const attackers = state[attackerSide].battlefield.filter((c) => c.attacking);
  for (const a of attackers) {
    const b = blocks[a.uid] ? state[defender].battlefield.find((c) => c.uid === blocks[a.uid]) : null;
    if (b) {
      let toBlocker = Math.max(0, a.power);
      let trample = 0;
      if (has(a, 'Trample')) {
        const need = has(a, 'Deathtouch') ? 1 : Math.max(0, b.toughness - b.damage);
        toBlocker = Math.min(toBlocker, need);
        trample = Math.max(0, a.power - toBlocker);
      }
      b.damage += toBlocker;
      if (has(a, 'Deathtouch') && a.power > 0) b.deathtouched = true;
      a.damage += b.power;
      if (has(b, 'Deathtouch') && b.power > 0) a.deathtouched = true;
      if (has(b, 'Lifelink') && b.power > 0) state.life[defender] += b.power;
      if (trample > 0) state.life[defender] -= trample;
      if (has(a, 'Lifelink') && a.power > 0) state.life[attackerSide] += a.power;
      log(state, `${a.name} wird von ${b.name} geblockt${trample > 0 ? ` (${trample} Trampelschaden)` : ''}.`);
    } else if (a.power > 0) {
      state.life[defender] -= a.power;
      if (has(a, 'Lifelink')) state.life[attackerSide] += a.power;
      log(state, `${a.name} trifft ${defender === 'player' ? 'dich' : 'den Gegner'} für ${a.power}.`);
    }
  }
  for (const who of ['player', 'opp']) {
    const z = state[who];
    const dead = z.battlefield.filter((c) => c.type === 'creature' && (c.damage >= c.toughness || (c.deathtouched && c.damage > 0)));
    for (const d of dead) log(state, `${d.name} stirbt.`);
    z.battlefield = z.battlefield.filter((c) => !dead.includes(c));
    z.graveyard.push(...dead);
    for (const c of z.battlefield) { c.attacking = false; c.deathtouched = false; }
  }
  checkLife(state);
}

/** Spieler greift mit den gewählten Kreaturen an; der Gegner blockt nach festen Regeln. */
export function declareAttack(state, uids) {
  if (state.winner || state.active !== 'player' || state.step !== 'main') return false;
  const attackers = state.player.battlefield.filter((c) => uids.includes(c.uid) && canAttack(c));
  if (!attackers.length) return false;
  for (const a of attackers) { a.attacking = true; if (!has(a, 'Vigilance')) a.tapped = true; }
  log(state, `Du greifst an mit: ${attackers.map((a) => a.name).join(', ')}.`);
  const blocks = opponentBlocks(state, attackers);
  resolveCombat(state, 'player', blocks);
  if (!state.winner) state.step = 'main2';
  return true;
}

/** Gegner-Blockregel: überlebender Blocker, der tötet > überlebender Blocker > Notblock bei tödlichem Schaden. */
export function opponentBlocks(state, attackers) {
  const blocks = {};
  const free = state.opp.battlefield.filter((c) => c.type === 'creature' && !c.tapped && !c.cantBlock)
    .sort((a, b) => a.power - b.power || a.toughness - b.toughness || a.uid.localeCompare(b.uid));
  const sorted = [...attackers].sort((a, b) => b.power - a.power || a.uid.localeCompare(b.uid));
  let incoming = sorted.reduce((s, a) => s + Math.max(0, a.power), 0);
  for (const a of sorted) {
    const options = free.filter((b) => !Object.values(blocks).includes(b.uid) && canBlock(b, a));
    const survives = (b) => !lethalTo(a, b);
    const best = options.find((b) => survives(b) && lethalTo(b, a)) || options.find(survives)
      || (incoming >= state.life.opp ? options[0] : null);
    if (best) { blocks[a.uid] = best.uid; incoming -= a.power; }
  }
  return blocks;
}

/** Spieler beendet seinen Zug: Der Gegner spielt nach fester Abfolge, bis er angreift oder fertig ist. */
export function endTurn(state) {
  if (state.winner || state.active !== 'player' || !['main', 'main2'].includes(state.step)) return false;
  cleanup(state);
  state.active = 'opp';
  for (const c of state.opp.battlefield) { c.tapped = false; c.sick = false; }
  state.opp.landsPlayed = 0;
  log(state, 'Zug des Gegners.');
  draw(state, 'opp', true);
  if (state.winner) return true;
  state.step = 'main';
  const landCard = state.opp.hand.find((c) => c.type === 'land');
  if (landCard) playCard(state, landCard.uid, 'opp');
  // Kreaturen in Hand-Reihenfolge wirken, solange Mana reicht (feste Abfolge)
  let cast = true;
  while (cast) {
    cast = false;
    for (const c of [...state.opp.hand]) {
      if (c.type !== 'land' && canPlay(state, c.uid, 'opp')) { playCard(state, c.uid, 'opp'); cast = true; break; }
    }
  }
  const attackers = opponentAttackers(state);
  if (attackers.length) {
    for (const a of attackers) { a.attacking = true; if (!has(a, 'Vigilance')) a.tapped = true; }
    log(state, `Gegner greift an mit: ${attackers.map((a) => a.name).join(', ')}.`);
    const blockers = state.player.battlefield.filter((b) => attackers.some((a) => canBlock(b, a)));
    if (blockers.length) { state.step = 'block'; state.pendingAttack = attackers.map((a) => a.uid); return true; }
    resolveCombat(state, 'opp', {});
  }
  finishOppTurn(state);
  return true;
}

/** Gegner-Angriffsregel: greift an, außer du hast einen ungetappten Blocker, der ihn tötet und dabei überlebt. */
export function opponentAttackers(state) {
  const defenders = state.player.battlefield.filter((c) => c.type === 'creature' && !c.tapped && !c.cantBlock);
  return state.opp.battlefield.filter((a) => canAttack(a) && a.power > 0 &&
    !defenders.some((b) => canBlock(b, a) && lethalTo(b, a) && !lethalTo(a, b)));
}

/** Spieler verteilt Blocker gegen den gegnerischen Angriff: { angreiferUid: blockerUid }. */
export function assignBlocks(state, blocks = {}) {
  if (state.winner || state.step !== 'block') return false;
  const used = new Set();
  const valid = {};
  for (const [aUid, bUid] of Object.entries(blocks)) {
    const a = state.opp.battlefield.find((c) => c.uid === aUid && c.attacking);
    const b = state.player.battlefield.find((c) => c.uid === bUid);
    if (a && b && !used.has(bUid) && canBlock(b, a)) { valid[aUid] = bUid; used.add(bUid); }
  }
  resolveCombat(state, 'opp', valid);
  state.pendingAttack = null;
  finishOppTurn(state);
  return true;
}

function finishOppTurn(state) {
  if (state.winner) return;
  cleanup(state);
  state.active = 'player';
  state.turn++;
  if (state.turn > MAX_TURNS) { state.winner = 'draw'; state.step = 'over'; log(state, 'Unentschieden – Zuglimit erreicht.'); return; }
  for (const c of state.player.battlefield) { c.tapped = false; c.sick = false; }
  state.player.landsPlayed = 0;
  state.step = 'main';
  log(state, 'Dein Zug.');
  draw(state, 'player');
}

function cleanup(state) {
  for (const who of ['player', 'opp']) for (const c of state[who].battlefield) { c.damage = 0; c.attacking = false; c.deathtouched = false; }
}

// ---------------- Handwerkzeuge für Effekte von Nicht-Kreatur-Zaubern ----------------

export function manualDamage(state, target, amount) {
  if (state.winner) return false;
  const n = Math.max(0, Math.min(99, Math.trunc(amount)));
  if (target === 'opp' || target === 'player') {
    state.life[target] -= n;
    log(state, `Manuell: ${n} Schaden an ${target === 'opp' ? 'Gegner' : 'dich'}.`);
  } else {
    const c = [...state.opp.battlefield, ...state.player.battlefield].find((x) => x.uid === target);
    if (!c) return false;
    c.damage += n;
    log(state, `Manuell: ${n} Schaden an ${c.name}.`);
    if (c.damage >= c.toughness && c.type === 'creature') destroy(state, c);
  }
  checkLife(state);
  return true;
}

export function manualGainLife(state, amount) {
  if (state.winner) return false;
  const n = Math.max(0, Math.min(99, Math.trunc(amount)));
  state.life.player += n;
  log(state, `Manuell: Du erhältst ${n} Leben.`);
  return true;
}

export function manualDraw(state) {
  if (state.winner) return false;
  draw(state, 'player');
  return true;
}

export function manualDestroy(state, uid) {
  if (state.winner) return false;
  const c = [...state.opp.battlefield, ...state.player.battlefield].find((x) => x.uid === uid);
  if (!c) return false;
  destroy(state, c);
  log(state, `Manuell: ${c.name} zerstört.`);
  return true;
}

function destroy(state, card) {
  const z = state[card.owner];
  z.battlefield = z.battlefield.filter((c) => c.uid !== card.uid);
  z.graveyard.push(card);
}

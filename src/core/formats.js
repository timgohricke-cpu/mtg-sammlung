// Formate, Bannlisten und Deckregeln (Papier). Reine Logik ohne DOM/Netzwerk.
// Welche Karte in welchem Format legal/gebannt/eingeschränkt ist, kommt von Scryfall (legalities) und wird
// wöchentlich über die Bannlisten aktualisiert. Hier stehen nur die Bauregeln je Format.
// Neues Format: Eintrag in FORMATS ergänzen. Unbekannte Formate aus Scryfall bekommen DEFAULT_RULES.

export const DEFAULT_RULES = Object.freeze({ min: 60, max: null, copies: 4, sideboard: 15, commander: false, singleton: false });

export const FORMATS = Object.freeze({
  standard: { label: 'Standard', ...DEFAULT_RULES },
  pioneer: { label: 'Pioneer', ...DEFAULT_RULES },
  modern: { label: 'Modern', ...DEFAULT_RULES },
  legacy: { label: 'Legacy', ...DEFAULT_RULES },
  vintage: { label: 'Vintage', ...DEFAULT_RULES },
  pauper: { label: 'Pauper', ...DEFAULT_RULES },
  premodern: { label: 'Premodern', ...DEFAULT_RULES },
  oldschool: { label: 'Old School', ...DEFAULT_RULES },
  commander: { label: 'Commander', min: 100, max: 100, copies: 1, sideboard: 0, commander: true, singleton: true },
  duel: { label: 'Duel Commander', min: 100, max: 100, copies: 1, sideboard: 0, commander: true, singleton: true },
  paupercommander: { label: 'Pauper Commander', min: 100, max: 100, copies: 1, sideboard: 0, commander: true, singleton: true },
  predh: { label: 'PreDH', min: 100, max: 100, copies: 1, sideboard: 0, commander: true, singleton: true },
  oathbreaker: { label: 'Oathbreaker', min: 60, max: 60, copies: 1, sideboard: 0, commander: true, singleton: true },
  casual: { label: 'Freies Spiel (ohne Format)', min: 40, max: null, copies: null, sideboard: null, commander: false, singleton: false, noLegality: true },
});

/** Formate, die Scryfall kennt, die aber nur digital gespielt werden – werden nicht angeboten. */
export const DIGITAL_FORMATS = new Set(['historic', 'timeless', 'gladiator', 'explorer', 'alchemy', 'brawl', 'standardbrawl', 'future', 'penny']);

export const ZONES = Object.freeze(['main', 'side', 'commander']);
export const ZONE_LABEL = Object.freeze({ main: 'Hauptdeck', side: 'Sideboard', commander: 'Commander' });

export function rulesFor(format) {
  return FORMATS[format] || { label: format, ...DEFAULT_RULES };
}

/** Alle anbietbaren Formate: bekannte + neue aus Scryfall-Daten (automatisch, z. B. nach dem Wochen-Update). */
export function availableFormats(knownFromData = []) {
  const keys = new Set(Object.keys(FORMATS));
  for (const k of knownFromData) if (/^[a-z]{2,20}$/.test(k) && !DIGITAL_FORMATS.has(k)) keys.add(k);
  return [...keys].map((key) => ({ key, ...rulesFor(key) }));
}

/**
 * Tatsächliche Legalität einer Karte: aktuelle Bannliste (wöchentlich geladen) hat Vorrang vor den
 * gespeicherten Kartendaten. So greifen neue Banns/Entbannungen sofort, ohne alle Sets neu zu laden.
 * @returns {'legal'|'not_legal'|'banned'|'restricted'}
 */
export function effectiveLegality(card, format, banlist = null) {
  if (rulesFor(format).noLegality) return 'legal';
  const stored = (card.legalities || {})[format];
  const list = banlist && banlist.formats && banlist.formats[format];
  const oid = card.oracleId || (card.standard && card.standard.oracleId);
  if (list && oid) {
    if (list.banned.includes(oid)) return 'banned';
    if (list.restricted.includes(oid)) return 'restricted';
    if (stored === 'banned' || stored === 'restricted') return 'legal';
  }
  return stored || 'not_legal';
}

export const LEGALITY_LABEL = Object.freeze({ legal: 'Legal', not_legal: 'Nicht erlaubt', banned: 'Gebannt', restricted: 'Eingeschränkt (max. 1)' });

/** Wie viele Exemplare dürfen in diesem Format ins Deck? (null = beliebig viele) */
export function copyLimit(card, format, legality) {
  const rules = rulesFor(format);
  const text = card.oracleText || (card.standard && card.standard.oracleText) || '';
  const type = card.typeLine || '';
  if (/\bBasic\b/.test(type) && /\bLand\b/.test(type)) return null;
  // Vorberechnet aus dem englischen Regeltext (kompakte Daten): 0 = beliebig viele, Zahl = Höchstzahl
  const dl = card.deckLimit ?? (card.standard && card.standard.deckLimit);
  if (dl === 0) return null;
  if (typeof dl === 'number' && dl > 0) return dl;
  if (/A deck can have any number of cards named/i.test(text)) return null;
  const upTo = /A deck can have up to (\w+) cards named/i.exec(text);
  if (upTo) {
    const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
    return words[upTo[1].toLowerCase()] || Number(upTo[1]) || rules.copies;
  }
  if (legality === 'restricted') return 1;
  return rules.copies;
}

/** Kann diese Karte Commander sein? */
export function canBeCommander(card, format = 'commander') {
  const type = card.typeLine || '';
  const text = card.oracleText || (card.standard && card.standard.oracleText) || '';
  const flag = card.canCommander || (card.standard && card.standard.canCommander) || /can be your commander/i.test(text);
  if (format === 'oathbreaker') return /\bPlaneswalker\b/.test(type);
  if (format === 'paupercommander') return /\bCreature\b/.test(type) && (card.rarity === 'uncommon' || flag);
  return (/\bLegendary\b/.test(type) && /\bCreature\b/.test(type)) || flag;
}

const BASIC_RE = /\bBasic\b.*\bLand\b|\bLand\b.*\bBasic\b/;

/**
 * Prüft ein Deck gegen die Formatregeln, die Bannliste und den eigenen Besitz.
 * @param {object} deck      { format, cards: [{ identity, qty, zone }] }
 * @param {Map} lookup       identity -> Kartendaten (Zusammenfassung mit legalities, typeLine, colorIdentity …)
 * @param {object} [o]       { banlist, ownedCount(identity) -> Anzahl Exemplare }
 * @returns {{ ok, errors: string[], warnings: string[], counts, cardStatus: Map }}
 */
export function validateDeck(deck, lookup, { banlist = null, ownedCount = null } = {}) {
  const rules = rulesFor(deck.format);
  const errors = [];
  const warnings = [];
  const counts = { main: 0, side: 0, commander: 0 };
  const perIdentity = new Map();
  const cardStatus = new Map(); // identity -> { legality, problems: [] }

  for (const c of deck.cards) {
    counts[c.zone] = (counts[c.zone] || 0) + c.qty;
    perIdentity.set(c.identity, (perIdentity.get(c.identity) || 0) + c.qty);
  }

  const commanders = deck.cards.filter((c) => c.zone === 'commander');
  const identityColors = new Set();
  if (rules.commander) {
    if (commanders.length === 0) errors.push(`${rules.label} braucht einen Commander.`);
    if (commanders.length > 2) errors.push('Höchstens zwei Commander (Partner).');
    for (const c of commanders) {
      const card = lookup.get(c.identity);
      if (!card) continue;
      if (!canBeCommander(card, deck.format)) errors.push(`${card.name} kann nicht Commander sein.`);
      for (const col of card.colorIdentity || []) identityColors.add(col);
    }
  } else if (commanders.length) {
    errors.push(`${rules.label} hat keinen Commander.`);
  }

  const total = counts.main + (rules.commander ? counts.commander : 0);
  if (rules.min && total < rules.min) errors.push(`Zu wenige Karten: ${total} von mindestens ${rules.min}.`);
  if (rules.max && total > rules.max) errors.push(`Zu viele Karten: ${total} von höchstens ${rules.max}.`);
  if (rules.sideboard !== null && counts.side > rules.sideboard) {
    errors.push(rules.sideboard === 0 ? `${rules.label} hat kein Sideboard.` : `Sideboard zu groß: ${counts.side} von höchstens ${rules.sideboard}.`);
  }

  for (const [identity, qty] of perIdentity) {
    const card = lookup.get(identity);
    const status = { legality: 'legal', problems: [] };
    cardStatus.set(identity, status);
    if (!card) { status.problems.push('Kartendaten fehlen'); warnings.push('Für eine Karte fehlen Daten – Set neu laden.'); continue; }
    status.legality = effectiveLegality(card, deck.format, banlist);
    if (status.legality === 'banned') { status.problems.push('Gebannt'); errors.push(`${card.name} ist in ${rules.label} gebannt.`); }
    if (status.legality === 'not_legal') { status.problems.push('Nicht erlaubt'); errors.push(`${card.name} ist in ${rules.label} nicht erlaubt.`); }
    const limit = copyLimit(card, deck.format, status.legality);
    if (limit !== null && qty > limit) {
      status.problems.push(`max. ${limit}`);
      errors.push(`${card.name}: ${qty} Exemplare, erlaubt sind ${limit}.`);
    }
    if (rules.commander && commanders.length && !commanders.some((c) => c.identity === identity)) {
      const outside = (card.colorIdentity || []).filter((c) => !identityColors.has(c));
      if (outside.length) { status.problems.push('Farbidentität'); errors.push(`${card.name} passt nicht zur Farbidentität des Commanders.`); }
    }
    if (ownedCount && !BASIC_RE.test(card.typeLine || '')) {
      const owned = ownedCount(identity);
      if (qty > owned) { status.problems.push(`nur ${owned} im Besitz`); warnings.push(`${card.name}: ${qty} im Deck, aber nur ${owned} in der Sammlung.`); }
    }
  }

  return { ok: errors.length === 0, errors, warnings, counts, total, cardStatus };
}

// ---------------- Export / Import im klassischen Textformat ----------------

/** Englischer Name für den Export (bei doppelseitigen Karten nur die Vorderseite, wie MTGO/Arena es erwarten). */
export function exportName(card) {
  return String(card.name || '').split(' // ')[0];
}

/**
 * Klassisches Deckformat:
 *   4 Lightning Bolt
 *   …
 *
 *   Sideboard
 *   2 Duress
 * Commander-Decks beginnen mit einem Abschnitt "Commander".
 */
export function exportDeckText(deck, lookup) {
  const line = (c) => `${c.qty} ${exportName(lookup.get(c.identity) || { name: c.name })}`;
  const byZone = (z) => deck.cards.filter((c) => c.zone === z).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const parts = [];
  const cmd = byZone('commander');
  if (cmd.length) parts.push(['Commander', ...cmd.map(line)].join('\n'));
  const main = byZone('main').map(line);
  parts.push(cmd.length ? ['Deck', ...main].join('\n') : main.join('\n'));
  const side = byZone('side');
  if (side.length) parts.push(['Sideboard', ...side.map(line)].join('\n'));
  return parts.join('\n\n') + '\n';
}

/**
 * Liest das klassische Textformat (auch Arena-Zeilen wie "4 Lightning Bolt (M10) 146").
 * @param {string} text
 * @param {Function} findByName  name -> { identity, name } | null
 * @returns {{ cards: Array, unknown: string[] }}
 */
export function parseDeckText(text, findByName) {
  const cards = [];
  const unknown = [];
  let zone = 'main';
  const lines = String(text || '').slice(0, 20000).split(/\r?\n/).slice(0, 400);
  let blankAfterMain = false;
  for (const raw of lines) {
    const ln = raw.trim();
    if (!ln) { if (cards.length && zone === 'main') blankAfterMain = true; continue; }
    if (/^(\/\/|#)/.test(ln)) continue;
    const header = ln.toLowerCase().replace(/:$/, '');
    if (header === 'commander') { zone = 'commander'; continue; }
    if (header === 'deck' || header === 'main' || header === 'maindeck') { zone = 'main'; blankAfterMain = false; continue; }
    if (header === 'sideboard' || header === 'side') { zone = 'side'; continue; }
    const m = /^(?:SB:\s*)?(\d{1,3})x?\s+(.+?)(?:\s+\([A-Za-z0-9]{2,8}\)\s*[\w★-]*)?$/.exec(ln);
    if (!m) { unknown.push(ln); continue; }
    const qty = Math.min(250, Number(m[1]));
    const name = m[2].trim();
    const card = findByName(name);
    if (!card) { unknown.push(name); continue; }
    let z = /^SB:/.test(ln) ? 'side' : zone;
    if (z === 'main' && blankAfterMain && zone === 'main' && !lines.some((l) => /^sideboard/i.test(l.trim()))) z = 'side';
    const existing = cards.find((c) => c.identity === card.identity && c.zone === z);
    if (existing) existing.qty += qty; else cards.push({ identity: card.identity, name: card.name, qty, zone: z });
  }
  return { cards, unknown };
}

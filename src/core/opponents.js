// Testgegner: je Farbe ein festes Deck aus Standard-Karten (Länder + Kreaturen ohne zielende Effekte).
// Die Reihenfolge der Bibliothek ist IMMER gleich – der Gegner wird nie gemischt, damit jedes Spiel reproduzierbar ist.
// Werte sind hier fest hinterlegt (funktioniert offline); Bilder werden bei Bedarf über den Namen von Scryfall geholt.

const c = (name, cost, cmc, power, toughness, keywords = [], extra = {}) =>
  ({ name, cost, cmc, power, toughness, keywords, type: 'creature', ...extra });
const land = (name, color) => ({ name, cost: '', cmc: 0, type: 'land', produces: [color] });

/** Reihenfolge der Bibliothek: L = Land, sonst Index in creatures. 30 Karten, gleiches Muster für alle Farben. */
const PATTERN = ['L', 0, 'L', 1, 'L', 2, 'L', 'L', 3, 'L', 4, 'L', 5, 'L', 0, 'L', 6, 1, 'L', 2, 'L', 3, 'L', 4, 'L', 5, 6, 'L', 0, 'L'];

export const OPPONENTS = Object.freeze({
  W: {
    label: 'Weiß – Flieger und Wächter', color: 'W', land: land('Plains', 'W'),
    creatures: [
      c('Savannah Lions', '{W}', 1, 2, 1),
      c('Elite Vanguard', '{W}', 1, 2, 1),
      c('Suntail Hawk', '{W}', 1, 1, 1, ['Flying']),
      c('Glory Seeker', '{1}{W}', 2, 2, 2),
      c('Siege Mastodon', '{4}{W}', 5, 3, 5),
      c('Serra Angel', '{3}{W}{W}', 5, 4, 4, ['Flying', 'Vigilance']),
      c('Glory Seeker', '{1}{W}', 2, 2, 2),
    ],
  },
  U: {
    label: 'Blau – Luftangriff', color: 'U', land: land('Island', 'U'),
    creatures: [
      c('Coral Merfolk', '{1}{U}', 2, 2, 1),
      c('Horned Turtle', '{2}{U}', 3, 1, 4),
      c('Wind Drake', '{2}{U}', 3, 2, 2, ['Flying']),
      c('Giant Octopus', '{3}{U}', 4, 3, 3),
      c('Air Elemental', '{3}{U}{U}', 5, 4, 4, ['Flying']),
      c('Mahamoti Djinn', '{4}{U}{U}', 6, 5, 6, ['Flying']),
      c('Wind Drake', '{2}{U}', 3, 2, 2, ['Flying']),
    ],
  },
  B: {
    label: 'Schwarz – Todesberührung', color: 'B', land: land('Swamp', 'B'),
    creatures: [
      c('Typhoid Rats', '{B}', 1, 1, 1, ['Deathtouch']),
      c('Walking Corpse', '{1}{B}', 2, 2, 2),
      c('Vampire Interloper', '{1}{B}', 2, 2, 1, ['Flying'], { cantBlock: true }),
      c('Vampire Nighthawk', '{1}{B}{B}', 3, 2, 3, ['Flying', 'Deathtouch', 'Lifelink']),
      c('Moaning Wall', '{2}{B}', 3, 0, 5, ['Defender']),
      c('Walking Corpse', '{1}{B}', 2, 2, 2),
      c('Vampire Nighthawk', '{1}{B}{B}', 3, 2, 3, ['Flying', 'Deathtouch', 'Lifelink']),
    ],
  },
  R: {
    label: 'Rot – Schnell und hart', color: 'R', land: land('Mountain', 'R'),
    creatures: [
      c('Raging Goblin', '{R}', 1, 1, 1, ['Haste']),
      c('Goblin Piker', '{1}{R}', 2, 2, 1, [], { cantBlock: true }),
      c('Gray Ogre', '{2}{R}', 3, 2, 2),
      c('Hill Giant', '{3}{R}', 4, 3, 3),
      c('Ogre Taskmaster', '{3}{R}', 4, 4, 3, [], { cantBlock: true }),
      c('Fire Elemental', '{3}{R}{R}', 5, 5, 4),
      c('Gray Ogre', '{2}{R}', 3, 2, 2),
    ],
  },
  G: {
    label: 'Grün – Große Biester', color: 'G', land: land('Forest', 'G'),
    creatures: [
      c('Grizzly Bears', '{1}{G}', 2, 2, 2),
      c('Runeclaw Bear', '{1}{G}', 2, 2, 2),
      c('Trained Armodon', '{1}{G}{G}', 3, 3, 3),
      c('Centaur Courser', '{2}{G}', 3, 3, 3),
      c('Giant Spider', '{3}{G}', 4, 2, 4, ['Reach']),
      c('Spined Wurm', '{4}{G}', 5, 5, 4),
      c('Craw Wurm', '{4}{G}{G}', 6, 6, 4),
    ],
  },
});

/** Die feste Bibliothek eines Gegners (30 Karten, immer gleiche Reihenfolge). */
export function opponentLibrary(color) {
  const o = OPPONENTS[color];
  if (!o) throw new RangeError('Unbekannter Gegner: ' + color);
  return PATTERN.map((p) => (p === 'L' ? { ...o.land } : { ...o.creatures[p] }));
}

// Sprache der Kartendaten: Deutsch, wenn eine deutsche Version existiert, sonst Englisch.
// Jeder Druck hat englische Felder (name, typeLine, oracleText, img) und optional p.de = { name, typeLine, text, img, imgBack }.

/** Liefert die anzuzeigenden Felder eines Drucks in der gewünschten Sprache. */
export function localized(print, lang = 'de') {
  const de = lang === 'de' && print && print.de ? print.de : null;
  return {
    name: (de && de.name) || print.name,
    typeLine: (de && de.typeLine) || print.typeLine || '',
    text: (de && de.text) || print.oracleText || '',
    img: (de && de.img) || print.img || null,
    imgBack: (de && de.imgBack) || print.imgBack || null,
    isGerman: !!(de && (de.name || de.text)),
  };
}

export const displayName = (print, lang) => localized(print, lang).name;

/** Kleines Bild (für Raster) in der gewünschten Sprache. */
export function smallImage(print, lang) {
  const img = localized(print, lang).img;
  return img ? img.s : null;
}

/**
 * Deutsche Bezeichnungen für häufige Schlüsselwörter (Scryfall liefert sie englisch).
 * Unbekannte Schlüsselwörter werden englisch angezeigt. Ergänzungen einfach hier eintragen.
 */
export const KEYWORD_DE = Object.freeze({
  'Flying': 'Fliegend', 'Trample': 'Trampelschaden', 'Haste': 'Eile', 'Vigilance': 'Wachsamkeit',
  'Deathtouch': 'Todesberührung', 'Lifelink': 'Lebensverknüpfung', 'First strike': 'Erstschlag',
  'Double strike': 'Doppelschlag', 'Reach': 'Reichweite', 'Menace': 'Bedrohlich', 'Hexproof': 'Fluchsicher',
  'Indestructible': 'Unzerstörbar', 'Flash': 'Aufblitzen', 'Defender': 'Verteidiger', 'Ward': 'Abwehr',
  'Prowess': 'Bravour', 'Scry': 'Hellsicht', 'Mill': 'Mahlen', 'Equip': 'Ausrüsten', 'Enchant': 'Verzaubern',
  'Flashback': 'Rückblende', 'Cycling': 'Umwandlung', 'Kicker': 'Bonus', 'Convoke': 'Einberufung',
  'Cascade': 'Kaskade', 'Landfall': 'Landung', 'Surveil': 'Überwachen', 'Explore': 'Erkunden',
  'Proliferate': 'Wuchern', 'Fight': 'Kämpfen', 'Investigate': 'Nachforschen', 'Crew': 'Bemannen',
  'Toxic': 'Giftig', 'Infect': 'Infizieren', 'Protection': 'Schutz', 'Storm': 'Sturm', 'Affinity': 'Affinität',
  'Exalted': 'Erhaben', 'Ninjutsu': 'Ninjutsu', 'Morph': 'Morph', 'Transform': 'Transformieren',
  'Mutate': 'Mutieren', 'Raid': 'Raubzug', 'Unearth': 'Ausgraben', 'Persist': 'Beharrlichkeit',
  'Fear': 'Furcht', 'Intimidate': 'Einschüchtern', 'Changeling': 'Wandelling', 'Treasure': 'Schatz',
  'Food': 'Nahrung', 'Venture into the dungeon': 'Ins Verlies vordringen', 'Partner': 'Partner',
  'Delve': 'Wühlen', 'Undying': 'Unsterblichkeit',
});

export function keywordLabel(keyword, lang = 'de') {
  return lang === 'de' && KEYWORD_DE[keyword] ? KEYWORD_DE[keyword] : keyword;
}

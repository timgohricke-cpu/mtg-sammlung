// Zentrale Konfiguration. Alles, was sich zwischen Versionen ändern kann, steht hier.
// Änderungen an Allowlists müssen auch in index.html (Content-Security-Policy) und sw.js nachgezogen werden.

export const APP_VERSION = '3.6.0';

/** Version des lokalen Datenbank-Schemas (IndexedDB). Bei Änderung Migration in data/storage.js ergänzen. */
export const DB_NAME = 'mtg-sammlung';
export const DB_VERSION = 4;

/**
 * Version der zwischengespeicherten Kartendaten. Erhöhen, wenn neue Felder aus Scryfall gebraucht werden:
 * Bereits geladene Sets gelten dann als veraltet und werden beim nächsten Öffnen neu geladen (Sammlung bleibt erhalten).
 * 2 = deutsche Texte/Bilder + Schlüsselwörter. 3 = Legalitäten, Stärke/Widerstand, erzeugtes Mana.
 * 4 = kompaktes Format (nur Deutsch, Englisch als Ersatz).
 */
export const CARD_DATA_VERSION = 4;

/** Version des Export-/Backup-Formats. Bei Änderung Migration in core/schema.js ergänzen. */
export const EXPORT_SCHEMA_VERSION = 3;

export const API_BASE = 'https://api.scryfall.com';

/** Nur diese Hosts dürfen per fetch() angesprochen werden. */
export const ALLOWED_API_HOSTS = Object.freeze(['api.scryfall.com']);

/** Nur Bilder von diesen Hosts werden angezeigt. */
export const ALLOWED_IMAGE_HOSTS = Object.freeze(['cards.scryfall.io', 'svgs.scryfall.io']);

/**
 * Server für die gemeinsame Live-Sammlung (Supabase). Der "anon"/"publishable"-Schlüssel ist öffentlich –
 * geschützt wird über Row Level Security (supabase/setup.sql). Leer = in der App unter "Mehr" eintragen.
 */
export const SYNC_SERVER = Object.freeze({ url: 'https://sfqiqkgolylvnebwqlci.supabase.co', key: 'sb_publishable_iTHS90RW7sr17_wGg6MQ-A_T0aCARMn' });

export const NETWORK = Object.freeze({
  /** Scryfall bittet um 50–100 ms Abstand zwischen Anfragen. */
  minDelayMs: 110,
  timeoutMs: 20000,
  maxRetries: 4,
  /** Größte akzeptierte API-Antwort (Bytes). Schutz vor Speicherüberlauf. */
  maxResponseBytes: 8 * 1024 * 1024,
  /** Sicherheitsgrenze für Seiten pro Set-Abfrage (175 Karten je Seite). */
  maxPagesPerQuery: 60,
});

export const LIMITS = Object.freeze({
  maxImportBytes: 15 * 1024 * 1024,
  maxCountPerFinish: 9999,
  maxSearchLength: 80,
  gridChunk: 90,
});

/** Diese Set-Typen sind standardmäßig ausgeblendet (in den Einstellungen änderbar). */
export const DEFAULT_HIDDEN_SET_TYPES = Object.freeze(['token', 'memorabilia', 'minigame']);

export const DEFAULT_SETTINGS = Object.freeze({
  /** 'standard' = immer Standardbild, 'best' = seltenste eigene Variante zeigen */
  imageMode: 'best',
  /** 'grey' = fehlende Karten grau, 'placeholder' = nur Platzhalter ohne Bild */
  missingStyle: 'grey',
  hiddenSetTypes: [...DEFAULT_HIDDEN_SET_TYPES],
  /** Zielanzahl Booster pro Tag (aus dem Chat: 2–4) */
  dailyPackGoal: 4,
  /** 'de' = deutsche Texte/Bilder (Englisch, wenn es keine deutsche Version gibt), 'en' = immer Englisch */
  cardLanguage: 'de',
  /** Modus beim Öffnen der App: 'sets' oder 'cards' */
  startMode: 'sets',
  /** Wöchentliches Update: neue Sets laden, Bannlisten, Legalitäten und Bilder auffrischen */
  autoUpdate: true,
  /** Verbundene Sammlungen in der Anzeige mitzählen (gemeinsame Ansicht) */
  showLinked: true, quickAdd: false,
});

export const RARITY_ORDER = Object.freeze({ common: 0, uncommon: 1, rare: 2, mythic: 3, special: 4, bonus: 5 });

export const RARITY_LABEL = Object.freeze({
  common: 'Common', uncommon: 'Uncommon', rare: 'Rare', mythic: 'Mythic', special: 'Special', bonus: 'Bonus',
});

export const SET_TYPE_LABEL = Object.freeze({
  core: 'Grundset', expansion: 'Erweiterung', masters: 'Masters', alchemy: 'Alchemy', masterpiece: 'Masterpiece',
  arsenal: 'Arsenal', from_the_vault: 'From the Vault', spellbook: 'Spellbook', premium_deck: 'Premium Deck',
  duel_deck: 'Duel Deck', draft_innovation: 'Draft Innovation', treasure_chest: 'Treasure Chest',
  commander: 'Commander', planechase: 'Planechase', archenemy: 'Archenemy', vanguard: 'Vanguard',
  funny: 'Fun / Un-Set', starter: 'Starter', box: 'Box Set', promo: 'Promo', token: 'Token',
  memorabilia: 'Memorabilia', minigame: 'Minigame', eternal: 'Eternal',
});

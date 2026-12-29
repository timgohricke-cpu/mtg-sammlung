# MTG Sammlung

Installierbare Handy-App (PWA) für eine Magic: The Gathering-Sammlung: alle Papier-Sets, Kartenbilder,
fehlende Karten ausgegraut, Varianten per Antippen, Fortschritt je Set und über alle Sets.

## Was die App kann

| Wunsch aus dem Chat | Umsetzung |
|---|---|
| Alle Sets in Magic (Papier) anzeigen | Set-Liste von Scryfall, digitale Sets ausgeschlossen. Token-, Memorabilia- und Minigame-Sets sind standardmäßig ausgeblendet und lassen sich in den Einstellungen einblenden. |
| Bilder der Karten | Offizielle Kartenbilder über Scryfall |
| Nicht gesammelte Karten ausgegraut | Graue Ebene über dem Bild. Alternativ in den Einstellungen: nur ein Platzhalter mit Namen. |
| Varianten beim Antippen (Holo/Foil, Full Art, Showcase …) | Das Kartenblatt zeigt jede Variante (Druck × Finish) mit Zähler, Preis und Tags. Nicht gesammelte Varianten sind ausgegraut. |
| Varianten zählen nicht zur Vervollständigung | Jede Karte zählt pro Set genau einmal, egal wie viele Varianten man hat. |
| Gleiche Karten in allen Sets abhaken, wenn der Text identisch ist | Die Karten-Identität wird aus dem kompletten Regeltext berechnet (Name, Kosten, Typ, Text, Stärke/Widerstand, alle Seiten). Gleicher Text bedeutet: in jedem Set abgehakt. Weicht der Text ab, bleibt die Karte getrennt. |
| Seltenste Variante oder Standard als Bild | Einstellung „Bild bei gesammelten Karten“. Foil-Karten bekommen zusätzlich einen Schimmer. |
| Fehlende Karten und Karten, die man nur in Standard hat | Statusfilter: „Fehlen noch“, „Nur Standard“, „Fehlen oder nur Standard“, „Gesammelt“, „Mit Variante“ |
| Nach Kategorien sortierbar, über alle Sets | Sortierung nach Nummer, Name, Manawert, Farbe, Typ, Seltenheit, Preis, Datum oder Anzahl Sets, im Set und im Karten-Modus |
| Zwei Modi | **Sets-Modus** (Set-Liste mit Fortschritt) und **Karten-Modus** (alle Karten wie die Sammlung in MTG Arena). Unten in der Navigation umschaltbar, der Startmodus ist einstellbar. |
| Filter wie in MTG Arena | Farben als Mana-Symbole (enthält / genau / höchstens), Manawert 0–7+, Kartentyp (inkl. Legendär und Standardland), Seltenheit, Schlüsselwörter, Sets und Sammlungsstatus, dazu Textsuche und Sortierung |
| Alles auf Deutsch | Kartenname, Typzeile, Regeltext und Bild auf Deutsch. Gibt es keine deutsche Version, wird automatisch Englisch gezeigt. Auf Wunsch zeigt die Karte zusätzlich den englischen Originaltext, die Sprache ist in den Einstellungen umschaltbar. |
| Filter oben rechts, Ansicht zeigt zuerst alle Karten | Knopf „Filter“ in der Kopfzeile öffnet das Filterblatt: Kartentyp als Klickauswahl ganz oben |
| Varianten mit Bildern und Beschriftung | Galerie im Kartenblatt: jedes Bild mit „Normal“, „Holo“ oder „Etched“ beschriftet, dazu Showcase/Borderless usw. |
| Sets nach Gesammeltem sortiert, Balken „x von y“ | Set-Liste als Binder-Rücken, meiste Karten oben |
| Set-Statistik | Je Seltenheit gesammelt/gesamt (jede Karte einmal), Exemplare insgesamt, fehlende Karten, Anzahl je Karte |
| Binder-Hintergrund, Set-Logo | Karten liegen in einem mitscrollenden Sammelordner, in der Set-Ansicht mit Set-Logo |
| Deckbau mit Formaten und Banns | Decks aus eigenen Karten, Regeln je Format, Bannlisten, rotes Overlay, Speichern/Bearbeiten, Export im klassischen Format |
| Testmodus | Eigenes Deck gegen feste Gegner (je Farbe einer), reproduzierbar, ohne zielende Zauber |
| Wöchentliche Updates | Neue Sets mit Bildern, Bannlisten, Legalitäten, Preise – automatisch beim Öffnen, wenn eine Woche vergangen ist |
| Android-App per Klick | „App installieren“-Knopf (Chrome), eigenes Icon in Mythic-Orange |
| Sammlungen verbinden | Eigene Sammlung als Datei teilen, Partner fügt sie hinzu → gemeinsame Ansicht (👥 = nur beim Partner) |
| Ganze Sammlung exportieren | Liste „4 Kartenname“ oder CSV (Set, Nummer, Foil) – für Deckbau in anderen Apps |
| Standardländer mit Anzahl | Eingeben/erhöhen/verringern, unabhängig vom Set; in jedem Set als gesammelt gezählt |
| Sammlungen live verbinden | Eine gemeinsame Sammlung auf mehreren Handys, Änderungen sofort sichtbar (einmalig Supabase einrichten: `supabase/ANLEITUNG.md`) |
| Farben je Set | Farbleiste im Set und Tabelle in der Statistik: wie viele Karten je Farbe gesammelt |
| Ausgaben tracken | Käufe eintragen (auch direkt beim Booster öffnen), Gesamtsumme, nach Art/Monat, Bilanz zum Sammlungswert |
| 2–4 Booster am Tag, langsam aufbauen | „Booster öffnen“: Karten per Sammlernummer oder Name schnell erfassen, Tagesziel und Hinweis bei Erreichen |

Außerdem kann man die Sammlung als JSON exportieren und importieren (mit Prüfsumme), sie funktioniert offline,
kann auf dem Startbildschirm installiert werden und hat ein helles und ein dunkles Design.

## Starten

```bash
npm install      # nur für Tests nötig (jsdom, fake-indexeddb, PGlite)
npm start        # lokaler Server mit Sicherheits-Headern: http://127.0.0.1:8080
npm test         # alle Tests parallel (~8 s): tests/*.test.mjs
npm i --no-save playwright-core && npm run perf   # Leistungsmessung mit Kartenpaket in Originalgröße (braucht Chrome)
```

Ohne Node genügt jeder statische Webserver. Die App braucht keinen Build-Schritt.

**Aufs Handy bringen:** Den Ordner auf einen HTTPS-Hoster laden (z. B. Netlify, Cloudflare Pages oder GitHub Pages),
die Adresse am Handy öffnen und „Zum Home-Bildschirm“ (iOS) bzw. „App installieren“ (Android) wählen.
Netlify und Cloudflare lesen die Datei `_headers` automatisch und setzen damit die Sicherheits-Header.

**Erster Start:** Die App lädt automatisch das Kartenpaket mit allen Sets (ca. 10–15 MB Download, im Mobilfunknetz mit Rückfrage).
Gespeichert werden nur deutsche Kartentexte und -bilder (Englisch nur, wenn es keine deutsche Version gibt).

**Kartenpaket:** `.github/workflows/pages.yml` baut jeden Montag mit `tools/build-data.mjs` aus den Scryfall-Massendaten
`data/manifest.json`, `data/oracle.json` und `data/sets/<code>.json` und veröffentlicht App + Paket auf GitHub Pages
(Einstellungen → Pages → Source: „GitHub Actions“). Gibt es (noch) kein Paket, lädt die App Sets einzeln von Scryfall.

## Aufbau

```
index.html            App-Hülle mit Content-Security-Policy
sw.js                 Service Worker (nur App-Dateien, Version = APP_VERSION)
manifest.webmanifest  PWA-Manifest
css/app.css           Gestaltung (mobile-first)
src/
  config.js           Versionen, Allowlists, Limits, Standardeinstellungen
  main.js             Start: Frame-Schutz, Speicher, Repository, UI, Service Worker
  core/               reine Logik ohne DOM und ohne Netzwerk
    security.js       URL-Allowlist, sicheres JSON, Validatoren, Ratenbegrenzer, SHA-256
    identity.js       Karten-Identität aus dem Regeltext
    variants.js       Standarddruck, Varianten-Tags, Seltenheits-Punkte, Preise
    model.js          Scryfall-Rohdaten → geprüfte, schlanke Datensätze
    collection.js     Sammlung (Anzahl je Druck × Finish), Besitz je Identität, Vervollständigung
    groups.js         Drucke → Kartengruppen, Zusammenfassungen für die globale Ansicht
    filters.js        Register für Status-Filter, Kategorien und Sortierungen
    schema.js         Export/Import mit Prüfsumme, Validierung und Migrationen
    events.js         Event-Bus
    codec.js          kompaktes Speicher-/Paketformat (nur Deutsch, Englisch als Ersatz)
    formats.js        Formate, Deckregeln, Legalität (Bannliste vor Kartendaten), Deck-Export/-Import
    decks.js          Deck-Datenmodell (anlegen, ändern, bereinigen)
    game.js           Testspiel-Engine (deterministisch)
    opponents.js      Die fünf festen Testgegner
    i18n.js           Deutsch/Englisch-Auswahl je Druck, deutsche Schlüsselwörter
  data/
    scryfall.js       API-Client (Rate-Limit, Timeout, Retries, Größenlimit)
    storage.js        Speicher-Adapter (IndexedDB oder Arbeitsspeicher) + DB-Migrationen
    package.js        lädt das wöchentliche Kartenpaket (gleicher Ursprung, geprüft)
    repository.js     Dienstschicht: das einzige, womit die UI spricht
  ui/
    dom.js            sicherer Element-Baukasten (kein innerHTML)
    app.js            Router + Navigation (registerRoute)
    install.js        „App installieren“ (beforeinstallprompt)
    components/       overlay, filterBar (Filter oben rechts), symbols, cardGrid, cardSheet (Varianten-Galerie), binder, setStats, installBanner
    views/            setsView + setView (Sets-Modus), cardsView (Karten-Modus), decksView + deckView (Deckbau), playView (Testspiel), packView, settingsView
tests/helpers.mjs     Testdaten + Helfer (simuliertes Scryfall, makeRepo, newDom, until)
tests/core|data|sync|ui-a|ui-b.test.mjs   Tests nach Bereich (laufen parallel)
tests/sql.test.mjs    supabase/setup.sql in echtem Postgres (PGlite)
tools/release.mjs     neue Version: Versionsnummern, Service-Worker-Liste, CHANGELOG
CLAUDE.md             Kurzanleitung für die Entwicklung (Befehle, wo ist was)
supabase/             setup.sql (Server der Live-Sammlung) + ANLEITUNG.md
tools/serve.mjs       lokaler Server mit Sicherheits-Headern
tools/build-data.mjs  baut das wöchentliche Kartenpaket (GitHub Actions)
tools/perf/           synthetisches Paket in Originalgröße + Messung in Chrome
_headers              Sicherheits-Header für Netlify/Cloudflare Pages
```

## Erweitern

- **Neuer Filter / neue Sortierung:** In `core/filters.js` einen Eintrag in `STATUS_FILTERS` oder `SORTS` ergänzen. Die Filterleiste übernimmt ihn automatisch.
- **Neue Ansicht:** Ein Modul in `ui/views/` mit `mount(container, ctx, params)` anlegen, das eine Aufräumfunktion zurückgibt. Dann in `ui/app.js` per `registerRoute` eintragen (optional auch in `NAV_ITEMS`).
- **Neues Feld aus Scryfall:** In `core/model.js` → `slimCard` aufnehmen (Typ prüfen, Länge begrenzen) und `CARD_DATA_VERSION` in `config.js` erhöhen. Bereits geladene Sets werden dann beim Öffnen automatisch neu geladen, die Sammlung bleibt erhalten.
- **Weitere Sprache:** In `data/scryfall.js` → `fetchGerman` als Vorlage nehmen (`lang:xx`), per `attachLocalized(prints, list, 'xx')` anhängen und `core/i18n.js` erweitern.
- **Deutsche Schlüsselwörter ergänzen:** `KEYWORD_DE` in `core/i18n.js`.
- **Neues Format / geänderte Deckregeln:** `FORMATS` in `core/formats.js`. Formate, die Scryfall neu einführt, erscheinen automatisch mit Standardregeln (60 Karten, 4 Kopien, 15 Sideboard). Banns kommen wöchentlich von Scryfall.
- **Neuer Testgegner:** Eintrag in `OPPONENTS` (`core/opponents.js`), nur Länder und Kreaturen ohne zielende Fähigkeiten.
- **Datenbank ändern:** `DB_VERSION` in `config.js` erhöhen und einen Schritt an `DB_MIGRATIONS` in `data/storage.js` anhängen.
- **Backup-Format ändern:** `EXPORT_SCHEMA_VERSION` erhöhen und in `core/schema.js` eine Migration von der Vorversion ergänzen.
- **Jede Auslieferung:** `APP_VERSION` (config.js) und `VERSION` (sw.js) gemeinsam erhöhen. Neue Dateien in die `SHELL`-Liste von `sw.js` eintragen; ein Test prüft beides. Danach `CHANGELOG.md` ergänzen.
- **Weiterer Host (z. B. Preis-API):** In `config.js`, in der CSP in `index.html`, in `_headers` und in `tools/serve.mjs` eintragen. Der CSP-Test prüft die Übereinstimmung.

## Sicherheit

- **Content-Security-Policy:** Nur eigene Skripte und Styles. Daten kommen ausschließlich von `api.scryfall.com`, Bilder nur von `cards.scryfall.io` / `svgs.scryfall.io`. Kein `unsafe-inline`, kein `eval`.
- **Kein innerHTML:** Alle Texte gehen als `textContent` ins DOM. `h()` verbietet Inline-Handler und prüft Bild- und Link-URLs. Ein Test durchsucht den Code nach `innerHTML`, `eval` und Ähnlichem.
- **API-Antworten werden nicht vertraut:** Host-Allowlist auch für `next_page`, Content-Type- und Größenprüfung, sicheres JSON gegen Prototype Pollution. Es werden nur bekannte Felder mit Typprüfung und Längenlimit übernommen. Fremde Bild-URLs werden verworfen.
- **Keine Query-Injection:** Set-Codes und Oracle-IDs werden per Regex geprüft, bevor eine Suchanfrage gebaut wird.
- **Netzwerk:** Ratenbegrenzung nach Scryfall-Vorgabe, Timeout, Backoff bei 429/5xx, Abbruch möglich, `credentials: omit`, `no-referrer`, keine Weiterleitungen.
- **Import:** Größenlimit, SHA-256-Prüfsumme, Formatversion, Validierung jedes Eintrags, Begrenzung aller Zahlen und Migrationen.
- **Clickjacking:** `X-Frame-Options: DENY` / `frame-ancestors 'none'` per Header. Zusätzlich startet die App per JavaScript nicht in fremden Frames.
- **Privatsphäre:** Keine Konten, keine Cookies, kein Tracking, keine Drittanbieter-Skripte. Die Daten bleiben auf dem Gerät. Optional kann der Speicher dauerhaft geschützt werden.
- **Gefährliche Aktionen** brauchen eine Bestätigung. „Alles löschen“ verlangt zusätzlich das eingetippte Wort LÖSCHEN.
- **Service Worker** cached nur eigene Dateien (keine undurchsichtigen Fremdantworten) und nimmt Nachrichten nur vom eigenen Origin an.
- **Lokaler Server:** Schutz vor Pfad-Traversal, blockiert `tests/`, `tools/`, `node_modules/` und Dotfiles und setzt alle Sicherheits-Header.

## Hinweise

- Scryfalls Richtlinien bitten darum, Kartenbilder nicht zu entsättigen oder umzufärben. Die App verändert die Bilddatei
  nicht, sondern legt beim Ausgrauen eine graue Ebene darüber. Wer auf Nummer sicher gehen will, stellt in den Einstellungen
  „Nur Platzhalter mit Name“ ein.
- Deutsche Texte und Bilder kommen von den deutschen Drucken bei Scryfall. Die Sammlung zählt weiterhin über die englischen Drucke (gleiche Set- und Sammlernummer), daher sind deutsche und englische Karte dieselbe Variante. Set-Namen und unbekannte Schlüsselwörter bleiben englisch. Die Preise sind Scryfall-Tageswerte, in EUR, ersatzweise in USD.
- Inoffizielle Fan-App, nicht von Wizards of the Coast unterstützt. Magic: The Gathering ™ & © Wizards of the Coast.

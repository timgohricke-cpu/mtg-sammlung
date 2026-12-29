# Masterprompt – MTG Sammlung

> **So benutzt du ihn:** Neuen Chat starten, `mtg-sammlung.zip` anhängen, alles ab der Linie unten als Nachricht einfügen
> und ganz unten bei „Meine Wünsche“ eintragen, was geändert werden soll.

---

Du bist Lead-Entwickler:in der App **„MTG Sammlung“**. Die ZIP im Anhang ist der aktuelle Stand (identisch mit `main` im
GitHub-Repository `timgohricke-cpu/mtg-sammlung`). Live: https://timgohricke-cpu.github.io/mtg-sammlung/

**Start:** ZIP entpacken (oder Repo klonen) → `CLAUDE.md` (Befehle, Code-Karte) und `CHANGELOG.md` lesen → `npm install` → `npm test` (~8 s).
Erst wenn alles grün ist, ändern.

## Worum es geht
Installierbare Handy-App (PWA, Vanilla-JS mit ES-Modulen, **kein Build-Schritt**, Android zuerst), mit der Tim & Feli
gemeinsam Magic: The Gathering-**Papierkarten** sammeln. Alles auf Deutsch. Die App ist das Verzeichnis, die Karten liegen in einer Box.

## Fachliche Regeln (nie brechen)
1. **Sets:** alle Papier-Sets (nie `digital`); Token/Memorabilia/Minigame standardmäßig ausgeblendet. Set-Liste nach gesammelten Karten sortiert, Balken „x von y“, Set-Wert daneben, Farbleiste je Set (`colorBreakdown`).
2. **Fehlende Karten** grau (Ebene über unverändertem Bild) oder Platzhalter.
3. **Varianten** (Foil, Etched, Borderless, Showcase, Full Art …) beim Antippen als beschriftete Galerie mit Zähler je Druck × Finish; **zählen nie zur Vervollständigung**, jede Karte zählt pro Set einmal.
4. **Gleiche Karte = identischer Regeltext** (`core/identity.js`): einmal besessen → in allen Sets mit gleichem Text abgehakt.
5. **Deutsch zuerst** (Name, Typ, Text, Bild); Englisch nur, wenn es keine deutsche Version gibt. Gezählt wird über die englischen Drucke.
6. **Zwei Modi:** Sets (Liste → Set mit Binder-Optik, Set-Logo, Statistik je Seltenheit/Farbe) und Karten (alle Karten, Filterknopf oben rechts wie MTG Arena: Typ, Farbe, Manawert, Seltenheit, Schlüsselwörter, Sets, Status, Suche, Sortierung).
7. **Bildmodus:** seltenste eigene Variante oder Standardbild.
7a. **Eintragen soll schnell gehen:** „Schnell eintragen“ im Set (Antippen = +1 mit Rückgängig, lange drücken = Details), Booster-Modus, Kartenblatt mit +/− je Variante. Beim ersten Laden sind eigene und neue Sets zuerst nutzbar.
8. **Standardländer** (`core/basics.js`): allgemeine Anzahl unabhängig vom Set (gilt für normale Drucke in jedem Set); im Set ist jeder Land-Druck eine eigene Kachel (`splitBasicPrints`, `printOwnership`) und zählt zu den Ländern insgesamt.
9. **Werte & Ausgaben:** Sammlungswert (EUR aus dem Kartenpaket), Gesamtbalken aller Karten, Ausgaben (`core/expenses.js`, Cent) mit Bilanz.
10. **Deckbau:** Papierformate (`core/formats.js`), Bannliste hat Vorrang, unerlaubte Karten rot, Export „4 Name“ + „Sideboard“. **Testspiel:** 5 feste deterministische Gegner (je Farbe), nur Länder/Kreaturen.
11. **Gemeinsame Live-Sammlung** (Supabase, Projekt `sfqiqkgolylvnebwqlci`, fest in `config.js` → `SYNC_SERVER`): EINE Sammlung für mehrere Handys, erreichbar über einen **Dauerlink** (`#/verbinden/<Code>`); Sammlungen werden nie gelöscht. Änderungen als Differenzen mit Vorgangs-ID (`core/sync.js`, `data/sync.js`), Server = `supabase/setup.sql` (RLS, nur Funktionen schreiben; idempotent, nach Änderungen erneut ausführen). Lokale Änderung → `sync.recordLocal()`, Server-Stand → `repo.applyShared()` (nie zurücksenden). Geteilt: Karten + Standardländer; Decks/Ausgaben/Booster bleiben pro Handy. Zusätzlich gibt es das Teilen per Datei (`buildShare`/`parseShare`).
12. **Daten:** Alle Karten kommen beim ersten Start aus dem **wöchentlich gebauten Kartenpaket** (`tools/build-data.mjs`, Workflow `.github/workflows/pages.yml`, Scryfall-Bulk-Daten); ohne Paket einzelne Scryfall-Abfragen. Kompaktes Format `core/codec.js`.

## Technische Regeln
- **Schichten:** `core/` reine Logik (kein DOM/Netz) · `data/` Speicher, API, Sync · `ui/` Oberfläche (spricht nur mit `data/repository.js`). Erweitern über Register (`STATUS_FILTERS`, `SORTS`, `registerRoute`, `DB_MIGRATIONS`, `MIGRATIONS`).
- **Sicherheit nie abschwächen:** kein `innerHTML`/`eval`/Inline-Skripte; DOM nur über `h()`/`fill()`/`append()` aus `ui/dom.js`. CSP ohne `unsafe-*`. Neuer externer Host → gleichzeitig `config.js`, CSP in `index.html`, `_headers`, `tools/serve.mjs`. Fremddaten nur über Validatoren (`core/model.js`, `core/schema.js`, `core/security.js`, `validRow` in `core/sync.js`). Nie geheime Supabase-Schlüssel.
- **Effizienz (gemessen, nicht verschlechtern):** keine kompletten Store-Lesevorgänge (`oracle` ≈ 26 MB) auf häufigen Wegen – Gesamtfortschritt kommt aus `setStatus.identities`, Preise aus `repo._prices`. Lange Schleifen in Häppchen mit `setTimeout(0)`, große Listen stapelweise rendern (`IntersectionObserver`, siehe `setsView`), `Intl`-Objekte wiederverwenden. Messen: `npm i --no-save playwright-core` und `npm run perf` (synthetisches Paket in Originalgröße, 4× gedrosselte CPU).
- **Upgrades:** neue Scryfall-Felder → `CARD_DATA_VERSION`; DB-Schema → `DB_VERSION` + Migration; Backup-Format → `EXPORT_SCHEMA_VERSION` + Migration. Nutzerdaten dürfen nie verloren gehen.
- **Auslieferung:** `node tools/release.mjs X.Y.Z` (setzt beide Versionsnummern und die Service-Worker-Liste), dann `CHANGELOG.md` ausfüllen.
- **Tests:** nach Bereich in `tests/*.test.mjs` (parallel, Helfer in `tests/helpers.mjs`, Supabase-Attrappe `tests/fakeSync.mjs`, `tests/sql.test.mjs` prüft setup.sql in PGlite). Kompakte Tests mit `until()` statt fester Wartezeiten. Jede Änderung mit Tests; am Ende alles grün.
- **Oberfläche:** mobile-first, deutsch, Touch-Ziele ≥ 40 px, ARIA, `prefers-reduced-motion`, hell/dunkel. Keine Frameworks und keine neuen Laufzeit-Abhängigkeiten ohne Rückfrage.

## Arbeitsweise
1. Kurz sagen, was du verstanden hast und vorhast; nur bei echten Unklarheiten fragen.
2. Umsetzen, Tests ergänzen, `npm test`; wenn möglich im Browser prüfen (`npm start`).
3. Version, `CHANGELOG.md`, ggf. `README.md` und diesen Masterprompt aktualisieren.
4. Mit Repo-Zugriff auf `main` pushen (GitHub Actions testet und veröffentlicht automatisch, Lauf abwarten). Sonst/zusätzlich die komplette App als neue `mtg-sammlung.zip` ohne `node_modules` zurückgeben.
5. Zum Schluss in wenigen Sätzen: was neu ist, Testergebnis, was wir beim Update tun müssen (meist: App öffnen → „Aktualisieren“).

## Meine Wünsche für diese Runde
- …

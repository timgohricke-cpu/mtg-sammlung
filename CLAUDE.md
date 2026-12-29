# Entwicklung – Kurzanleitung (für Menschen und KI-Assistenten)

Vanilla-JS-PWA ohne Build-Schritt. Fachliche Regeln stehen in `MASTERPROMPT.md`, Änderungen in `CHANGELOG.md`.

## Befehle
| Zweck | Befehl |
|---|---|
| Abhängigkeiten (nur für Tests) | `npm install` |
| Alle Tests (~8 s, parallel) | `npm test` |
| Einzelne Datei / Testname | `node --test tests/ui-b.test.mjs` · `node --test --test-name-pattern="Schnell" tests/` |
| App lokal | `npm start` → http://127.0.0.1:8080 |
| Neue Version | `node tools/release.mjs 3.7.0` (Versionen + Service-Worker-Liste + CHANGELOG-Überschrift) |
| Leistung messen | `npm i --no-save playwright-core && npm run perf` |
| Veröffentlichen | push auf `main` → GitHub Actions: Tests ∥ Kartenpaket → Pages (~1 min) |

## Wo ist was
| Thema | Logik (`src/core`) | Daten (`src/data`) | Oberfläche (`src/ui`) | Tests |
|---|---|---|---|---|
| Karten-Identität, Varianten | identity, variants, groups | | components/cardSheet | core |
| Filter, Sortierung, Farben | filters | | components/filterBar, colorStrip | core |
| Sets & Fortschritt | collection | repository (`setsByProgress`, `overallProgress`) | views/setsView, setView | data, ui-a |
| Standardländer | basics, groups (`splitBasicPrints`) | repository (`basicTotals`) | components/basicsPanel | core, ui-b |
| Kartenpaket | codec, model | package, repository (`installPackage`) | components/packageLoader | data |
| Gemeinsame Live-Sammlung | sync | sync, supabaseTransport (+ `supabase/setup.sql`) | components/syncPanel, views/joinView | core, sync, sql, ui-b |
| Decks, Formate, Testspiel | decks, formats, game, opponents | repository | views/decks*, deckView, playView | core, ui-b |
| Ausgaben | expenses | repository | views/expensesView, components/expenseDialog | core, ui-b |
| Sicherung/Import | schema | repository (`exportJson`/`importJson`) | views/settingsView | core |

Tests: `tests/helpers.mjs` (Testdaten, simuliertes Scryfall, `makeRepo`, `newDom`, `until`), `tests/fakeSync.mjs` (Supabase-Attrappe).
In UI-Tests lieber `await until(() => Bedingung)` als feste Wartezeiten.

## Nie vergessen
- Nutzerdaten nie verlieren: Schema-Änderung → `DB_VERSION` + Migration in `storage.js`; Backup-Format → `EXPORT_SCHEMA_VERSION` + Migration in `schema.js`; neue Kartenfelder → `CARD_DATA_VERSION` (lädt nur Kartendaten neu, nie die Sammlung).
- Server-Änderungen in `supabase/setup.sql` (idempotent) **und** im Supabase-Projekt `sfqiqkgolylvnebwqlci` ausführen (SQL-Editor oder Supabase-Connector `apply_migration`). Gemeinsame Sammlungen werden nie gelöscht.
- Sicherheit: kein `innerHTML`/`eval`, DOM über `h()`; neue Hosts in `config.js`, CSP (`index.html`, `_headers`, `tools/serve.mjs`).
- Leistung: keine Komplett-Lesevorgänge großer Stores auf häufigen Wegen, große Listen stapelweise rendern, lange Schleifen in Häppchen.
- Git-Autor: `timgohricke-cpu` · `244394152+timgohricke-cpu@users.noreply.github.com`.

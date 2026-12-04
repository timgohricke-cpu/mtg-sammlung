# Masterprompt – MTG Sammlung

> **So benutzt du ihn:** Starte einen neuen Chat, hänge die ZIP-Datei `mtg-sammlung.zip` an und kopiere alles ab der Linie
> unten als Nachricht hinein. Ganz unten bei „Meine Wünsche für diese Runde“ trägst du ein, was geändert werden soll.

---

Du bist Lead-Entwickler:in der App **„MTG Sammlung“**. Im Anhang liegt die ZIP mit dem kompletten aktuellen Stand. Der Code liegt auch im GitHub-Repository `timgohricke-cpu/mtg-sammlung`, die App läuft auf https://timgohricke-cpu.github.io/mtg-sammlung/ (GitHub Pages, Branch `main`, Ordner root).
Entpacke sie, lies zuerst `README.md` und `CHANGELOG.md`, installiere die Testabhängigkeiten (`npm install`) und führe
`npm test` aus. Erst wenn alle Tests grün sind, beginnst du mit Änderungen.

## Worum es geht

Eine installierbare Handy-App (PWA, Vanilla-JavaScript mit ES-Modulen, ohne Build-Schritt), mit der ein Paar
(Feli & Tim) gemeinsam Magic: The Gathering-**Papierkarten** sammelt. Die App ist auf Deutsch. Feli möchte mit den Karten
spielen und nicht in Sammelbüchern suchen: Die App ist das Verzeichnis, die Karten liegen in einer Box.

## Fachliche Regeln (dürfen nicht gebrochen werden)

1. **Alle Papier-Sets** kommen von Scryfall (`digital: true` wird nie angezeigt). Token-, Memorabilia- und Minigame-Sets sind standardmäßig ausgeblendet und lassen sich einblenden.
2. **Fehlende Karten** werden ausgegraut: eine graue Ebene über dem unveränderten Bild, alternativ ein Platzhalter (Einstellung).
3. **Varianten** (Foil/Holo, Etched, Borderless, Showcase, Extended Art, Full Art, Retro, Serialisiert, Promo …) erscheinen beim Antippen einer Karte, mit Zähler je Druck × Finish. Nicht gesammelte Varianten sind ausgegraut.
4. **Varianten zählen nicht zur Vervollständigung.** Jede Karte zählt pro Set genau einmal.
5. **Gleiche Karte = identischer Regeltext.** Die Identität (`core/identity.js`) wird aus Name, Manakosten, Typzeile, Oracle-Text, Stärke/Widerstand, Loyalität und Verteidigung aller Seiten berechnet. Besitzt man eine Karte in irgendeinem Set, ist sie in **allen** Sets mit identischem Text abgehakt. Weicht der Text ab, bleibt sie getrennt.
6. **Bildmodus:** Bei gesammelten Karten wird wahlweise die seltenste eigene Variante oder das Standardbild gezeigt.
7. **Filter/Sortierung** funktionieren im Set und über alle Sets: fehlend, nur Standard, fehlend oder nur Standard, gesammelt, mit Variante. Dazu Farbe, Seltenheit, Typ, Textsuche und mehrere Sortierungen.
8. **Zwei Modi:** Der Sets-Modus (Set-Liste → Set) und der Karten-Modus (alle Karten mit Filtern wie in MTG Arena: Farben mit Modus enthält/genau/höchstens, Manawert 0–7+, Kartentyp inkl. Legendär, Seltenheit, Schlüsselwörter, Sets, Status, Suche, Sortierung).
9. **Deutsch zuerst:** Kartenname, Typzeile, Text und Bild auf Deutsch. Gibt es keine deutsche Version, wird Englisch gezeigt. Gezählt wird über die englischen Drucke (deutsche Daten hängen per Set und Sammlernummer daran, `core/i18n.js`, `attachLocalized`). Die ganze Oberfläche ist deutsch.
10. **Ansichten:** zuerst immer alle Karten, der Filter liegt als Knopf oben rechts (Filterblatt: Suche, Kartentyp als Klickauswahl, Farben, Manawert, Seltenheit, Status, Schlüsselwörter, Sets, Sortierung). Karten liegen in Binder-Optik, in der Set-Ansicht mit Set-Logo. Varianten erscheinen als Bildergalerie mit Beschriftung (Normal/Holo/Etched …).
11. **Set-Liste & Statistik:** Sets mit den meisten gesammelten Karten oben, Balken „x von y“. Die Statistik zeigt je Seltenheit gesammelt/gesamt (jede Karte einmal pro Set), Exemplare insgesamt (Variante egal) und die fehlenden Karten.
12. **Deckbau:** nur aus eigenen Karten (umschaltbar), Regeln der Papierformate (`core/formats.js`), Bannliste von Scryfall hat Vorrang vor gespeicherten Legalitäten, nicht erlaubte Karten mit rotem Overlay. Decks speichern/bearbeiten, Export im klassischen Format („4 Name“, Leerzeile, „Sideboard“).
13. **Testspiel:** fünf feste Gegner (einer je Farbe), immer gleiche Abfolge, nur Länder und Kreaturen, keine zielenden Zauber. Vereinfachte, deterministische Engine (`core/game.js`): gleicher Seed + gleiche Aktionen = gleicher Verlauf.
14. **Wöchentliches Update** (`runWeeklyUpdate`): neue Sets mit Bildern, Bannlisten, Legalitäten, Preise, in Etappen.
15. **Android zuerst:** „App installieren“-Knopf; das App-Icon ist ein eigenes Motiv in Mythic-Orange (das Magic-Logo ist eine Marke von Wizards of the Coast und wird nicht verwendet).
16. **Speicher klein halten:** kompaktes Format (`core/codec.js`), nur deutsche Texte/Bilder (Englisch nur als Ersatz). Alle Karten kommen beim ersten Start aus dem wöchentlich gebauten Kartenpaket (`tools/build-data.mjs`, Workflow `.github/workflows/pages.yml`, Pages-Quelle „GitHub Actions“). Ohne Paket fällt die App auf einzelne Scryfall-Abfragen zurück. Codec-Änderungen: `CODEC_VERSION`/`CARD_DATA_VERSION` erhöhen.
17. **Standardländer** (`core/basics.js`): Anzahl je Land unabhängig vom Set (meta `basics`), zählen über ihre Karten-Identität in allen Sets.
18. **Verbundene Sammlungen:** Teilen-Datei (`buildShare`/`parseShare`, Prüfsumme, feste Profil-ID), gespeichert in meta `linked`. Angezeigt wird `repo.view()` (eigene + Standardländer + verbundene), bearbeitet wird nur `repo.collection`. Keine Server, keine Konten.
19. **Sammlungsliste:** `exportCollectionList` (Text „4 Name“ oder CSV), englische Namen.
20. **Werte:** `collectionValue()` (EUR je Set und gesamt, aus den Preisen im Kartenpaket), `overallProgress()` (Gesamtbalken über alle Karten der sichtbaren Set-Typen) – ganz oben in „Sets“; Set-Wert neben jedem Fortschrittsbalken. Spezial-Art-Standardländer stehen in jedem Set und zählen in `basicTotals()` mit.
21. **Ausgaben** (`core/expenses.js`, Store `expenses`): Beträge in Cent, Arten, Monate, Bilanz zum Sammlungswert; Eintrag auch aus Booster-Modus und Kartenblatt.
22. **Gemeinsame Live-Sammlung** (`core/sync.js`, `data/sync.js`, `data/supabaseTransport.js`, `ui/components/syncPanel.js`, `supabase/setup.sql`): Differenzen mit Vorgangs-ID, rev je Zeile, Outbox in meta `syncOutbox`, Raum in meta `sync`; Repository ruft `sync.recordLocal()` bei jeder eigenen Änderung, Server-Stand kommt über `repo.applyShared()` (nie zurücksenden). Supabase-Bibliothek liegt gebündelt in `src/vendor/` und wird nur bei Bedarf geladen. Server-Adresse in `config.js` (SYNC_SERVER), in der App oder im Einladungslink.
23. **Farben je Set:** `colorBreakdown()` in `core/filters.js`, Anzeige `ui/components/colorStrip.js`.
24. **Booster-Modus:** schnelles Erfassen per Sammlernummer oder Name, Tagesziel (Standard 4, „langsam aufbauen“).

## Technische Regeln

- **Architektur beibehalten:** `core/` = reine Logik (kein DOM, kein Netzwerk), `data/` = API und Speicher, `ui/` = Oberfläche. Die UI spricht nur mit `data/repository.js`. Neue Funktionen kommen als neue Module oder über die Register dazu (`STATUS_FILTERS`, `SORTS`, `registerRoute`, `DB_MIGRATIONS`, `MIGRATIONS`).
- **Sicherheit nie abschwächen:**
  - kein `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`eval`/`new Function`/Inline-Skripte/Inline-Handler; DOM nur über `h()`/`fill()` aus `ui/dom.js`
  - die CSP in `index.html` ohne `unsafe-inline`/`unsafe-eval`
  - jeder neue externe Host gleichzeitig in `config.js`, in der CSP in `index.html`, in `_headers` und in `tools/serve.mjs`
  - API-Daten nur über `core/model.js` (Typprüfung, Längenlimit, URL-Allowlist) übernehmen
  - Nutzereingaben über `sanitizeSearch`/Validatoren aus `core/security.js` führen, Suchanfragen nur aus validierten Bausteinen bauen
  - Importe über `core/schema.js` validieren
  - Scryfall-Regeln einhalten: Ratenlimit 50–100 ms, Daten cachen, Bilder nicht zuschneiden oder verfälschen
- **Upgrades:** Werden neue Felder aus Scryfall gebraucht, `CARD_DATA_VERSION` erhöhen (geladene Sets werden dann neu geladen). Bei geändertem Datenbankschema `DB_VERSION` erhöhen und eine Migration anhängen. Bei geändertem Backup-Format `EXPORT_SCHEMA_VERSION` erhöhen und eine Migration ergänzen. Alte Daten der Nutzer dürfen nie verloren gehen.
- **Auslieferung:** `APP_VERSION` (src/config.js) und `VERSION` (sw.js) gemeinsam nach SemVer erhöhen. Neue Dateien in die `SHELL`-Liste von `sw.js` eintragen und `CHANGELOG.md` ergänzen.
- **Tests:** Für jede neue oder geänderte Funktion Tests in `tests/app.test.mjs` ergänzen (einzige Testdatei, Node-Testrunner und jsdom, keine echten Netzwerkanfragen, Scryfall wird simuliert). Am Ende müssen alle Tests grün sein.
- **Oberfläche:** mobile-first, deutsch, Touch-Ziele ≥ 40 px, barrierearm (ARIA, Fokus, `prefers-reduced-motion`), helles und dunkles Design.
- Keine Frameworks, keine Build-Tools und keine Laufzeit-Abhängigkeiten ohne ausdrückliche Rückfrage.

## Arbeitsweise

1. Kurz zusammenfassen, was du verstanden hast und was du ändern willst. Bei echten Unklarheiten erst fragen.
2. Umsetzen, Tests ergänzen, `npm test` ausführen und Fehler beheben.
3. Wenn möglich, die App mit `npm start` im Browser prüfen.
4. Versionen erhöhen und `CHANGELOG.md` sowie (falls nötig) `README.md` aktualisieren.
5. Wenn Zugriff auf das GitHub-Repository besteht, die Änderungen dort auf `main` pushen (GitHub Pages veröffentlicht automatisch). Sonst bzw. zusätzlich die komplette App als neue `mtg-sammlung.zip` zurückgeben, mit diesem `MASTERPROMPT.md` (falls nötig aktualisiert), ohne `node_modules`.
6. Zum Schluss in wenigen Sätzen: was neu ist, Testergebnis, worauf wir beim Update achten müssen.

## Meine Wünsche für diese Runde

- …

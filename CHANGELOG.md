# Änderungen

## 3.6.0 – 2026-12-29
- **Dauerlink für die gemeinsame Sammlung:** Unter „Mehr“ steht der Link fest sichtbar (Kopieren/Teilen), in „Sets“ gibt es den Knopf „🔗 Link“. Mit dem Link kommt man jederzeit wieder hinein – auch auf einem neuen Handy oder nach dem Löschen der App. Wer schon verbunden ist, landet direkt in der Sammlung; aus einer anderen Sammlung kann man wechseln. Name ist freiwillig.
- **Gemeinsame Sammlungen werden nie mehr gelöscht**, auch wenn alle sie verlassen (Server-Funktion geändert und im Supabase-Projekt eingespielt).
- **Standardländer im Set:** Jeder Land-Druck (auch Full Art, Showcase …) ist eine eigene Karte im Set-Raster und wird wie jede andere Karte eingetragen. Er zählt zu den Standardländern insgesamt; allgemein gezählte Länder gelten weiter für die normalen Drucke. Die separate Länderleiste im Set entfällt.
- **Schnell eintragen:** Schalter im Set – Antippen = +1 (mit „Rückgängig“), lange drücken = Details und Varianten.
- **Sofort loslegen:** Beim ersten Laden kommen deine Sets und die neuesten zuerst; fertige Sets sind gleich benutzbar. Der Karten-Modus zeigt die ersten Karten sofort und lädt den Rest im Hintergrund.
- **Schnellere Weiterentwicklung:** Tests in sechs parallel laufende Dateien mit gemeinsamen Helfern aufgeteilt (31 s → 8 s), Wartezeiten durch Bedingungen ersetzt; CI baut Tests und Kartenpaket parallel, npm-Cache, Paket-Cache wird nur noch bei paketrelevanten Änderungen neu gebaut; `tools/release.mjs` für Versionen; `CLAUDE.md` als Code-Karte.
- Keine Datenänderung nötig: Sammlung, Decks, Ausgaben und Einstellungen bleiben unverändert.
- 208 Tests

## 3.5.0 – 2026-12-29
**Schneller** (gemessen mit Kartenpaket in Originalgröße, Chrome mit 4-fach gedrosselter CPU ≈ Mittelklasse-Handy):
| | vorher | jetzt |
|---|---|---|
| Erstinstallation aller Karten | 183 s | 79 s |
| danach blockiert | 114 s | 0,3 s |
| App-Start bis Sets sichtbar | 38 s | 2,5 s |
| Karten-Modus öffnen | 62 s | 7,7 s (längste Blockade 1,3 s statt 3 s) |
| Suche | 1,6 s | 0,7 s |
- Gesamtfortschritt wird aus den Set-Infos im Speicher berechnet statt alle ~38.000 Kartendatensätze zu lesen.
- Unverändertes Kartenpaket wird beim Wochen-Update nicht neu geschrieben; nach der Erstinstallation läuft kein zweites Update.
- Installation entpackt Sets mit den Karteninfos im Speicher (keine zehntausende Einzelzugriffe), schreibt große Mengen in Blöcken.
- Sammlungswert merkt sich Preise – jede Änderung wird nur noch im Speicher nachgerechnet.
- Set-Liste baut nur sichtbare Zeilen (weitere beim Scrollen); mehrere Änderungen kurz nacheinander werden zusammengefasst.
- Sortieren mit einem wiederverwendeten Collator, Euro-Formatierer wird nur einmal angelegt, lange Schleifen geben die Oberfläche zwischendurch frei.
- Neu: `npm run perf` (Werkzeuge in `tools/perf/`), Masterprompt gestrafft.
- 205 Tests

## 3.4.1 – 2026-12-04
- Eigener Supabase-Server fest eingebaut: „Gemeinsame Sammlung erstellen“ funktioniert ohne Einrichtung.

## 3.4.0 – 2026-12-04
- **Gemeinsame Live-Sammlung:** Handys zu EINER Sammlung verbinden. Wer eine Karte einträgt, ist sofort beim anderen sichtbar (Supabase, kostenlos).
  - Erstellen → Einladungslink (z. B. WhatsApp) → Beitreten; beim Beitreten eigene Karten dazuzählen oder nicht übernehmen (wird gesichert, später wiederherstellbar).
  - Änderungen werden als +1/−1 übertragen: gleichzeitige Änderungen gehen nie verloren, doppelt gesendete zählen nur einmal (Vorgangs-ID).
  - Offline weiter eintragen; Warteschlange übersteht Neustarts und wird beim Wiederverbinden zusammengeführt.
  - Status in „Sets“ (👥 Name · 🟢 Live) und unter „Mehr“; Verlassen behält die Karten auf dem Handy.
  - Sicherheit: anonyme Anmeldung, Zugriff nur mit 16-stelligem Code (80 Bit, nur Hash gespeichert), Row Level Security, Schreiben nur über geprüfte Server-Funktionen, geheime Schlüssel werden abgelehnt, CSP erlaubt nur *.supabase.co.
  - Server-Skript `supabase/setup.sql` + Klick-Anleitung `supabase/ANLEITUNG.md`; das Skript wird in einem echten Postgres (PGlite) getestet.
  - Teilen per Datei heißt jetzt „Sammlung als Datei teilen“ (bleibt für Leute ohne Server).
- **Farben je Set:** Im Set-Kopf eine Farbleiste (Weiß, Blau, Schwarz, Rot, Grün, Mehrfarbig, Farblos, Länder) mit „gesammelt/gesamt“, komplette Farben hervorgehoben; in der Set-Statistik eine Tabelle „Nach Farbe“ mit Balken.
- 203 Tests (inkl. SQL-Test), dazu Ende-zu-Ende-Test mit zwei Browsern und der echten Supabase-Bibliothek

## 3.3.0 – 2026-12-03
- **Ausgaben tracken:** Käufe eintragen (Booster, Display/Box, Einzelkarte, Fertigdeck/Bundle, Zubehör, Sonstiges) mit Betrag, Anzahl, Datum, optional Set und Notiz; bearbeiten und löschen.
- Ausgaben-Seite: Gesamtsumme, Anzahl Booster mit Durchschnittspreis, Aufteilung nach Art, Liste nach Monaten, Vergleich mit dem Sammlungswert (Bilanz).
- In „Sets“ steht unter dem Sammlungswert „Ausgegeben: … · Bilanz …“ (antippen öffnet die Ausgaben).
- Booster öffnen: Preis eintragen → automatisch als Ausgabe gespeichert, der letzte Preis je Set wird vorgeschlagen.
- Kartenblatt: „Kauf eintragen“ für Einzelkarten (Preis der gewählten Variante wird vorgeschlagen).
- Ausgaben sind in der Sicherung enthalten (Backup-Format 3, alte Sicherungen werden übernommen); Datenbank-Version 4.
- 188 Tests

## 3.2.0 – 2026-12-01
- **Gesamtübersicht ganz oben in „Sets“:** Wert der Sammlung in Euro und ein Balken, wie viele aller Magic-Karten man schon hat („x von y Magic-Karten“).
- **Set-Wert:** neben jedem Set (Liste und Set-Ansicht) steht, was die eingetragenen Karten dieses Sets wert sind (Scryfall/Cardmarket-Preise; Holo- und Etched-Preise getrennt).
- **Spezial-Art-Standardländer je Set:** jede Set-Ansicht zeigt die Standardländer des Sets einzeln (Full Art, Showcase …) mit Anzahl. Sie zählen automatisch zu den Standardländern insgesamt („Wald: 28 insgesamt, davon 4 aus Sets“).
- 184 Tests

## 3.1.0 – 2026-12-01
- **Standardländer** (Ebene, Insel, Sumpf, Gebirge, Wald, Ödnis, verschneite Länder): Anzahl eingeben, erhöhen oder verringern. Sie gilt unabhängig vom Set – hat man Wälder, ist „Wald“ in jedem Set gesammelt. Panel oben in den Sets und im Kartenblatt.
- **Sammlungen verbinden:** eigene Sammlung als Datei teilen (z. B. per WhatsApp), die andere Person fügt sie hinzu → gemeinsame Ansicht (Fortschritt, Filter, Deckbau zählen beide Sammlungen). Karten nur beim Partner sind mit 👥 markiert, im Kartenblatt steht, wer wie viele hat. Erneut teilen aktualisiert, ohne doppelt zu zählen. Gemeinsame Ansicht abschaltbar, Verbindung trennbar.
- **Ganze Sammlung exportieren:** Liste „4 Kartenname“ (alle Varianten zusammengefasst, inkl. Standardländer) oder CSV mit Set, Nummer und Foil – nur eigene oder gemeinsame Karten, zum Kopieren, Teilen oder Speichern.
- Sicherung enthält jetzt auch die Standardländer
- 181 Tests

## 3.0.2 – 2026-12-01
- Abgebrochener Karten-Download wird beim nächsten Start automatisch fortgesetzt (nur fehlende Sets).

## 3.0.1 – 2026-12-01
- Updates zuverlässiger: Eine neue Version lädt ihre Dateien immer frisch vom Server und liest nur aus ihrem eigenen Speicher.

## 3.0.0 – 2026-12-01
- **Alle Karten beim ersten Start:** Ein GitHub-Job baut jede Woche ein fertiges Kartenpaket aus den Scryfall-Massendaten (alle Papier-Sets). Die App lädt es beim ersten Start automatisch im WLAN (im Mobilfunknetz nach Rückfrage) – ein Download von ca. 10–15 MB statt tausender Einzelabfragen.
- **Viel kleiner:** kompaktes Speicherformat – Karteninfos einmal pro Karte, verkürzte Bild-Links, nur deutsche Texte und Bilder (Englisch nur, wenn es keine deutsche Version gibt). Gemessen an Foundations etwa 7-mal kleiner als vorher.
- **Wöchentliches Update** über das Paket: nur geänderte Sets werden geladen; Bannlisten ergeben sich direkt aus den Legalitäten.
- Ohne Paket (z. B. bevor der GitHub-Job das erste Mal lief) funktioniert alles wie bisher über Scryfall.
- Sprachwahl entfernt – die App ist immer auf Deutsch.
- Datenbank-Version 3: alter, großer Karten-Cache wird einmalig verworfen (Sammlung, Decks und Einstellungen bleiben erhalten).
- 171 Tests

## 2.0.1 – 2026-12-01
- Update-Hinweis erscheint auch, wenn die neue Version schon im Hintergrund bereitliegt; die installierte App sucht alle 6 Stunden nach Updates

## 2.0.0 – 2026-12-01
- **Bilder gut sichtbar:** Fehlende Karten sind nur noch leicht ausgegraut statt fast schwarz.
- **Varianten als Bildergalerie:** jede Variante mit großem Bild und Beschriftung (Normal / Holo / Etched, Showcase, Borderless …), dazu Zähler und Preis.
- **Sammelordner-Optik:** Karten liegen in einem Binder mit Ringen und Kartentaschen, der mitscrollt. In der Set-Ansicht ist das Set-Logo der Hintergrund, und die Set-Liste besteht aus Binder-Rücken.
- **Filter oben rechts:** Die Ansichten zeigen zuerst alle Karten, der Filter (Suche, Kartentyp als Klickauswahl, Farben, Manawert, Seltenheit, Status, Schlüsselwörter, Sets, Sortierung) öffnet sich über den Knopf. Aktive Filter stehen als Zeile mit „Zurücksetzen“ darüber.
- **Set-Liste:** Sets mit den meisten gesammelten Karten stehen oben, unter jedem Set ein Balken mit „x von y“.
- **Set-Statistik:** gesammelt je Seltenheit (jede Karte zählt pro Set einmal), Exemplare insgesamt (Varianten egal), Liste der fehlenden Karten, Anzahl je gesammelter Karte, „Fehlende im Binder zeigen“. Kacheln zeigen die Gesamtanzahl („3×“).
- **Deckbau:** Decks aus der eigenen Sammlung mit den Regeln der Papierformate (Standard, Pioneer, Modern, Legacy, Vintage, Pauper, Premodern, Old School, Commander, Duel Commander, Pauper Commander, PreDH, Oathbreaker, freies Spiel) und den aktuellen Bannlisten. Gebannte oder nicht erlaubte Karten haben ein rotes Overlay. Decks lassen sich benennen, speichern und bearbeiten, Export im klassischen Format („4 Kartenname“, Sideboard), Import aus Text (auch Arena-Zeilen, deutsche Namen).
- **Testspiel:** das eigene Deck gegen fünf feste Gegner (einer je Farbe) mit reproduzierbarer Abfolge, ohne zielende Zauber; Werkzeuge für Zaubereffekte; Seed für reproduzierbares Mischen.
- **Wöchentliches Update:** Set-Liste (neue Sets werden mit Bildern automatisch geladen), Bannlisten aller Formate, Legalitäten, Preise und deutsche Daten veralteter Sets (in Etappen). Abschaltbar, manuell auslösbar.
- **Android:** Knopf „App installieren“ (ein Klick in Chrome), neues eigenes App-Icon in Mythic-Orange, App-Verknüpfungen (Sets, Karten, Decks).
- Datenbank-Version 2 (Decks), Backup-Format 2 (mit Decks), Kartendaten-Version 3 (Legalitäten) – alles mit automatischer Migration
- 158 Tests

## 1.1.0 – 2026-12-01
- Zwei Modi: **Sets-Modus** und **Karten-Modus** (alle Karten wie die Sammlung in MTG Arena), mit einstellbarem Startmodus
- Filter wie in MTG Arena: Farben als Mana-Symbole mit Modus enthält/genau/höchstens, Manawert 0–7+, Kartentyp (eine Karte kann mehrere Typen haben, z. B. Artefaktkreatur; dazu Legendär und Standardland), Seltenheit, Schlüsselwörter (deutsch, mit Anzahl), Sets; Abzeichen mit Anzahl aktiver Filter; „Alle Filter zurücksetzen“
- Deutsche Kartendaten: Name, Typzeile, Regeltext und Bild auf Deutsch, Englisch als Ersatz; englischer Originaltext aufklappbar; Sprache umschaltbar
- Mana-Kosten als Symbole im Kartenblatt
- Suche (auch im Booster-Modus) findet deutsche und englische Namen und Texte
- Bereits geladene Sets werden einmalig automatisch neu geladen (Datenversion 2); die Sammlung bleibt erhalten
- Alte Adresse `#/all` leitet in den Karten-Modus um
- 124 Tests

## 1.0.0 – 2026-12-01
Erste Version.
- Set-Übersicht aller Papier-Sets mit Fortschritt, Suche und Massen-Download
- Set-Ansicht mit ausgegrauten fehlenden Karten, Filtern und Sortierung
- „Alle Karten“ über alle geladenen Sets (eine Kachel pro Karte mit identischem Regeltext)
- Kartenblatt mit allen Varianten (Druck × Finish), Zählern und Preisen; weitere Drucke lassen sich nachladen
- Set-übergreifendes Abhaken bei identischem Regeltext; Varianten zählen nicht zur Vervollständigung
- Bildmodus „seltenste eigene Variante“ oder „Standard“; Foil-Schimmer
- Booster-Modus mit Tagesziel
- Export/Import mit Prüfsumme und Migrationen, Offline-Betrieb, installierbar
- Sicherheitsmaßnahmen siehe README
- Testsuite mit 104 Tests

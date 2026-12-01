# Änderungen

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

# Änderungen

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

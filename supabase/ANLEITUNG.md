# Gemeinsame Live-Sammlung einrichten (einmalig, ca. 5 Minuten)

Nur **eine Person** muss das machen. Alle anderen treten später einfach über den Einladungslink bei.

1. **Konto:** <https://supabase.com> → „Start your project“ → mit GitHub anmelden.
2. **Projekt anlegen:** „New project“ → Name z. B. `mtg-sammlung`, ein Datenbank-Passwort erzeugen lassen
   (gut aufheben, die App braucht es nicht), Region **Central EU (Frankfurt)**, Plan **Free** → „Create new project“.
   Kurz warten, bis das Projekt bereit ist.
3. **Datenbank einrichten:** Links „SQL Editor“ → „New query“ → den kompletten Inhalt von
   [`supabase/setup.sql`](https://github.com/timgohricke-cpu/mtg-sammlung/blob/main/supabase/setup.sql) einfügen
   (auf GitHub oben rechts „Copy raw file“) → **Run**. Es muss „Success“ erscheinen.
4. **Anonyme Anmeldung erlauben:** Links „Authentication“ → „Sign In / Providers“ →
   **„Allow anonymous sign-ins“** einschalten → Save. (Niemand braucht ein Passwort oder eine E-Mail.)
5. **Adresse und Schlüssel kopieren:** „Project Settings“ → „API Keys“ (bzw. „Data API“):
   - **Project URL** (`https://xxxx.supabase.co`)
   - **Publishable key** (`sb_publishable_…`) – oder den älteren **anon**-Key (`eyJ…`).
   - ⚠️ **Niemals** den `secret`- bzw. `service_role`-Schlüssel verwenden – die App lehnt ihn ab.
6. **In der App:** „Mehr“ → „Gemeinsame Sammlung (live)“ → „Server einrichten“ → beides einfügen → „Server speichern“.
   Danach „Gemeinsame Sammlung erstellen“ → „Einladen“ → Link per WhatsApp schicken.
   Der Link enthält die Server-Adresse, die eingeladene Person muss also nichts einrichten.

## Gut zu wissen
- **Kostenlos:** Der Free-Plan reicht für viele Sammlungen (500 MB Datenbank).
- **Pause:** Kostenlose Projekte pausieren nach 7 Tagen ganz ohne Nutzung. Dann im Supabase-Dashboard
  auf „Restore project“ tippen – die Daten bleiben erhalten. Solange die App genutzt wird, passiert das nicht.
- **Offline:** Die App funktioniert weiter; Änderungen werden übertragen, sobald wieder Netz da ist.
- **Sicherheit:** Lesen und Schreiben nur für Geräte, die dem Raum mit dem 16-stelligen Code beigetreten sind
  (Row Level Security). Gespeichert wird nur ein Hash des Codes. Wer den Link hat, kann mitmachen –
  also nur an Leute schicken, denen ihr vertraut.
- **Was geteilt wird:** Karten (inkl. Varianten/Foil) und Standardländer. Decks, Ausgaben und Booster-Verlauf bleiben pro Handy.
- `setup.sql` kann nach App-Updates gefahrlos erneut ausgeführt werden.

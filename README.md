# Reverse

Das Rückwärts-Sprechspiel fürs Handy. Eine Web-App, die man auf den Startbildschirm legen kann.

## Spielidee

1. **Geheim:** Der Vorgeber geht in einen Nebenraum, nimmt einen Satz auf und hört ihn rückwärts an,
   bis er das Kauderwelsch nachsprechen kann (zum Üben: langsamer und endlos abspielen).
2. **Vorführen:** Zurück bei allen spricht er das Rückwärts-Gehörte nach. Die App nimmt es auf.
   Der Knopf **Rückwärts** dreht diese Aufnahme um, und heraus kommt ungefähr der Originalsatz.
3. **Raten:** Wer will, nimmt einen eigenen Versuch auf (das Rätsel nachsprechen) und spielt ihn rückwärts ab.
   Tipps lassen sich notieren.
4. **Auflösung:** Das Original wird vorwärts abgespielt. Richtiger Tipp: 2 Punkte, der Vorgeber bekommt
   1 Punkt, wenn jemand richtig lag. Der nächste Spieler gibt vor.

Aufnahmen bleiben nur im Speicher des Geräts und sind nach dem Neuladen weg. Nichts wird hochgeladen.
Gespeichert werden nur Spielernamen und Punkte (im Browser).

## Zugang

Anmeldung mit Google über die eigene Supabase (`https://supabase.preview.horizoncrew.de`, Schema `reverse`).
Benutzen darf die App nur, wer freigeschaltet ist. Der Inhaber ist fest als Admin eingetragen
(`reverse.inhaber()` in `supabase/htca/001_reverse.sql`). Admins schalten weitere Google-Konten frei:
Konto oben rechts → **Freigaben verwalten**. Wer nicht freigeschaltet ist, kann nach der Anmeldung
den Zugang anfragen und erscheint dann dort.

Im Entwicklungsserver (`npm run dev`) gibt es keine Anmeldung.

## Aufbau

| Datei | Inhalt |
|---|---|
| `src/main.js` | Bildschirme, Ablauf der Runde, Punkte |
| `src/audio.js` | Aufnehmen (MediaRecorder), Stille abschneiden, umdrehen, abspielen (Web Audio) |
| `src/auth/` | Anmeldung, Freischaltung, Admin-Bereich (wie in snake-world) |
| `src/style.css` | Layout |
| `supabase/htca/001_reverse.sql` | Schema `reverse`: Konten, Anfragen, Funktionen |
| `public/` | Manifest, Offline-Speicher (`sw.js`), Symbole (`npm run icons` erzeugt die PNGs aus `icon.svg`) |

## Befehle

```
npm install
npm run dev      # Entwicklungsserver ohne Anmeldung
npm run build    # Bau nach dist/
```

## Auf dem Server einrichten (Projekt netcup-server)

1. `supabase/htca/001_reverse.sql` einspielen (`apps/supabase-apps.sh reverse`).
2. Schema `reverse` zu `PGRST_DB_SCHEMAS` hinzufügen, PostgREST neu starten.
3. Rückkehr-Adresse der Vorschau bei der Anmeldung (GoTrue) erlauben, z. B. `https://reverse.preview.horizoncrew.de/**`.
4. Vorschau in Coolify anlegen: Repo `jgilzem/reverse`, Zweig `main`, Bau `npm ci && npm run build`,
   ausliefern `dist/` als statische Seite, alle unbekannten Pfade auf `index.html`, Auto-Deploy an.
5. Mikrofon braucht https und die Erlaubnis im Browser. Die Seite darf keinen `Permissions-Policy`-Kopf
   senden, der `microphone` verbietet (falls gesetzt: `microphone=(self)`).

# Reverse: Hinweise für Claude

- Web-App ohne Framework: Vite, reines JavaScript (ES-Module), Texte und Kommentare auf Deutsch, Anrede „du“.
- Aufnahmen nie hochladen und nie dauerhaft speichern, sie bleiben im Speicher der Seite (`src/audio.js`).
- Anmeldung und Freischaltung wie in snake-world (`src/auth/`). Neue Datenbank-Änderungen als neue Datei
  `supabase/htca/002_….sql` anhängen, eingespielte Dateien nicht mehr ändern.
- Vor dem Commit: `npm run build` muss fehlerfrei laufen.
- Vorschau baut der Server (Coolify, Projekt netcup-server) aus `main`. Aus dem devbox-Container gibt es
  keinen Zugriff auf Coolify, Docker oder den Host.

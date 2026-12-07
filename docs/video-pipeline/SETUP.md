# Tägliche Videos – Einrichtung

Die Pipeline rendert jeden Morgen um 06:00 (Zürcher Zeit) die Videos (Daily-Resultat von gestern, Teaser für heute, montags das Endless-Video der Vorwoche) und schickt sie um 07:00 per Telegram. Gestartet werden die Läufe vom Cloudflare Worker in `scheduler/` (GitHubs eigener Zeitplan war Stunden zu spät). Du postest sie auf TikTok/Instagram und wählst dort die Musik.

Du brauchst einmalig etwa 15 Minuten für die Einrichtung.

## 1. Telegram-Bot

1. In Telegram **@BotFather** öffnen → `/newbot` → Name (z. B. «Outski Videos») und Benutzername (muss auf `bot` enden, z. B. `outski_videos_bot`).
2. BotFather schickt dir den **Token** (`123456789:AA…`). Das ist `TELEGRAM_BOT_TOKEN`.
3. Deinem neuen Bot eine beliebige Nachricht schicken (z. B. «hallo»), sonst darf er dir nicht schreiben.
4. Die **Chat-ID** ermitteln: im Browser `https://api.telegram.org/bot<TOKEN>/getUpdates` öffnen (Token einsetzen) und bei `"chat":{"id":…}` die Zahl kopieren. Das ist `TELEGRAM_CHAT_ID`.

## 2. Gemini-API-Key (Gratis-Kontingent)

1. [aistudio.google.com](https://aistudio.google.com) → mit Google-Konto anmelden → **Get API key** → **Create API key**.
2. Den Key kopieren. Das ist `GEMINI_API_KEY`.
   Ohne Key (oder wenn die API streikt) nimmt die Pipeline die festen Vorlagen. Die Videos entstehen trotzdem.
   Modell: `gemini-3.5-flash-lite` (mit Ausweichmodellen). Mit der Variable `GEMINI_MODEL` lässt sich ein anderes wählen.

## 3. Video-Token

Ein langes Zufallspasswort, mit dem die Pipeline die Spuren vom Server holt. Erzeugen, z. B. in PowerShell:

```powershell
-join ((48..57) + (97..122) | Get-Random -Count 40 | ForEach-Object { [char]$_ })
```

Das ist `VIDEO_API_TOKEN`.

## 4. Secrets eintragen

**GitHub** → Repository → *Settings* → *Secrets and variables* → *Actions* → *New repository secret*:

| Secret | Wert |
|---|---|
| `BACKEND_URL` | Adresse des Spiels auf Render, z. B. `https://daily-descent.onrender.com` (ohne `/` am Ende) |
| `VIDEO_API_TOKEN` | aus Schritt 3 |
| `GEMINI_API_KEY` | aus Schritt 2 |
| `TELEGRAM_BOT_TOKEN` | aus Schritt 1 |
| `TELEGRAM_CHAT_ID` | aus Schritt 1 |

**Render** → Service *daily-descent* → *Environment* → `VIDEO_API_TOKEN` mit **demselben** Wert hinzufügen → speichern (Render startet neu). Ohne diese Variable gibt es `/api/video/...` nicht.

## 5. Erster Lauf

GitHub → *Actions* → **Video render** → *Run workflow* → Typ `all`, Haken bei **Send to Telegram right away** → *Run workflow*.
Nach etwa 15–20 Minuten sind die drei Videos in Telegram. Danach läuft alles von selbst.

Einzelne Videos oder andere Tage: Typ und Datum im selben Formular wählen. Die Videos eines Laufs bleiben 3 Tage als Artefakt beim Lauf (*Summary* → *Artifacts*).

## Spieler des Tages (07:00)

Jeden Morgen um 07:00 (Zürcher Zeit) schickt derselbe Bot, wie viele **echte Personen** gestern gespielt haben (ganzer Tag, ohne Fake-Fahrer und gesperrte Spieler), dazu wie viele davon neu sind und wie viele Daily / Endless gefahren sind. Gezählt wird, wer mindestens einen Run abgeschickt hat.
Workflow: **Daily players** (`.github/workflows/daily-players.yml`). Von Hand: *Actions* → **Daily players** → *Run workflow* (leer = gestern, mit heutigem Datum = bis jetzt).

## Gut zu wissen

- **Fehler** kommen als Telegram-Nachricht «Video failed: …» mit Link zum Lauf.
- Ohne `BACKEND_URL` rendert die Pipeline nur mit den Fake-Fahrern (Warnung im Lauf).
- Die Fake-Fahrer fahren als Bots auf der echten Map. Echte Fahrer zeigen ihre echte Spur, sobald sie mit der neuen Version gespielt haben.
- **Lokal** (Node 22, Chrome): `cd video-pipeline && npm install && npm run video -- --type daily-result --offline --dry-run` → `video-pipeline/out/<datum>/`.
- Jedes Video wird nach dem Rendern gegen die Abnahme-Checkliste geprüft (Länge, Grösse, Hook, keine erfundenen Zahlen …). Das Ergebnis steht in der `.json` neben dem Video.

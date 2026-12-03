# Outski – Tägliche Video-Pipeline: Vorgehensplan

Dieser Plan ist für Claude Code geschrieben. Arbeite ihn Phase für Phase ab. Nach jeder Phase: Tests laufen lassen, kurz zusammenfassen, auf einem eigenen Branch committen. Bei den mit **STOP** markierten Punkten zuerst Silvan fragen.

## Ziel

Ein automatisches System, das täglich kurze Hochformat-Videos (10–20 s) aus Outski erzeugt und per Telegram an Silvan schickt. Er postet sie selbst auf TikTok und Instagram und wählt die Musik dort in der App.

## Festgelegte Entscheidungen

| Thema | Entscheidung |
|---|---|
| Videos | **Daily-Resultat** (Berg von gestern, fertige Rangliste) und **Daily-Teaser** (Berg von heute, «Kannst du das schlagen?»), täglich. **Endless-Wochenvideo** jeden Montag. |
| Fahrer | Top 100 der Rangliste, **inklusive Fake-Fahrer**. Echte Fahrer zeigen ihre echte Spur, Fake-Fahrer werden simuliert. |
| Sichtbar | Alle 100 als Ghosts, **nur die Top 3** mit Namen, Farbe und vollem Modell. |
| Kamera | Mix: Drohnen-Totale, Verfolgerkamera beim Führenden, Schnitte zu Highlights, Zieleinfahrt in Zeitlupe. |
| Sprache/Stimme | Englisch, **Kokoro TTS** (gratis, lokal in CI). |
| Texte | LLM (**Google Gemini, Gratis-Kontingent**) formuliert jeden Tag neu. Fallback auf Vorlagen, wenn die API scheitert. |
| Hook | Rotierende Varianten (siehe unten), Text-Overlay + gesprochen. |
| Musik | **Keine.** Nur Stimme und Spiel-Sounds (Wind, Ski). |
| Plattformen | TikTok, Instagram Reels (manueller Upload). |
| Lauf | GitHub Actions mit Cron. Rendern am Abend, Versand am nächsten Morgen. |
| Versand | Neuer Telegram-Bot, eigener Chat mit Silvan. |

**Feste Regel für Texte:** Stimme und Overlays nennen nie erfundene Zahlen wie die «riders on the mountain today» oder eine Gesamtzahl an Fahrern. Erlaubt sind Daten aus der Rangliste und dem Lauf: Siegerzeit, Abstände, Namen der Top 3, Tagesthema, Abschnitte, Tricks.

## Videoformat

- 1080×1920, 30 fps, H.264 (yuv420p, CRF ~20, `-preset veryfast`), AAC 128 kbit/s, `.mp4`, 15–18 s.
- Untertitel eingebrannt, gross, mit Kontur, satzweise.
- Safe Zones für die App-Oberflächen freihalten: oben ~220 px, unten ~420 px, rechts ~140 px.
- Pro Video zusätzlich eine `.txt` mit Caption-Vorschlag und Hashtags.

### Dramaturgie Daily-Resultat (~16 s)

| Zeit | Inhalt |
|---|---|
| 0–2 s | Hook: Overlay + Stimme, Massenstart von oben, Lawine bricht los |
| 2–6 s | Verfolgerkamera im Feld, Ghosts überall, erste Stürze |
| 6–11 s | 2–3 schnelle Schnitte zu Highlights (Sprungreihe, Gabelung, Überholmanöver um Platz 1), teils Zeitraffer 2–3× |
| 11–14 s | Zieleinfahrt von #1 in Zeitlupe, Zeit gross eingeblendet |
| 14–16 s | Podium-Karte Top 3 mit Zeiten + «Beat it → outski.ch» |

### Dramaturgie Daily-Teaser (~12 s)

Drohnenflug über den Berg von heute im Tageslicht-Thema, die Highlights des Bergs angespielt, Bestzeit von gestern als Herausforderung, CTA.

### Endless-Wochenvideo (~18 s)

Die besten 3 Runs der Woche nacheinander (#3 → #2 → #1), je mit Distanz, Punkten und dem besten Trick-Moment. Jede Endless-Map hat ihren eigenen Seed.

### Hook-Varianten (rotieren, pro Video zufällig per Datum-Seed, keine Wiederholung innerhalb von 7 Tagen)

1. "100 skiers. 1 avalanche. Only one wins."
2. "Yesterday's winner did this mountain in {time}."
3. "{winner} beat everyone by {gap}. Watch how."
4. "Most people crash right here." (Schnitt auf die schwerste Stelle)
5. "This is today's mountain. You get one shot." (Teaser)
6. "Can you beat {time}? Nobody else could."
7. "The avalanche is faster than you think."
8. "{theme} mode. 950 meters. No mistakes allowed."

Das LLM darf eine Variante umformulieren, aber Struktur und Fakten bleiben.

---

## Phase 0 – Bestandsaufnahme (zuerst, noch nichts ändern)

Klären und in `docs/video-pipeline/FINDINGS.md` festhalten:

1. Wie ist das Repo aufgebaut (Spiel, Backend, CI, Tests)? Wie wird die HTML-Datei gebündelt?
2. **Ghost:** Wo wird er gespeichert (localStorage? Backend?) und in welchem Format (Positionen oder Eingaben)?
3. **Determinismus:** Laufen Physik und Spawns mit festem Zeitschritt und Seed? Ergibt ein Lauf mit denselben Eingaben denselben Verlauf? Ein Test dafür: einen Lauf mit aufgezeichneten Eingaben zweimal abspielen und die Endposition vergleichen.
4. Wie wird ein Resultat eingereicht (Endpoint, Payload, Run-Session, Plausibilitätsprüfung)?
5. Wie entstehen die Fake-Fahrer (wo, welche Daten: Name, Zeit, Zeitpunkt des Auftauchens)?
6. Wie entsteht die Map aus dem Seed? Lässt sie sich ohne UI laden? Wo liegen die zwei sicheren Spuren?
7. Gibt es schon eine Kamera- oder Drohnenflug-Logik (Startbildschirm), die wiederverwendet werden kann?
8. Wie lange braucht der Headless-Chrome in CI pro Frame bei 1080×1920?

**STOP:** Silvan die Ergebnisse kurz zusammenfassen. Wenn die Physik nicht deterministisch ist, wird in Phase 1 die Spur als Positionen gespeichert, nicht als Eingaben.

## Phase 1 – Spuren echter Läufe speichern

- **Client:** Während eines Laufs die Spur aufzeichnen: 20 Hz, pro Sample `t, x, y, z, yaw, pitch, roll` plus Ereignisse (Sprung, Trick, Sturz, Rückwärts). Werte quantisieren (z. B. cm, 0.01 rad), als kompaktes Array, gzip/Base64 beim Einreichen.
- **Backend (Spring Boot):** Neue Tabelle `run_trace` (run_id, mode, date/week, seed, trace bytea, created_at). Nur speichern, wenn der Lauf in die Top 100 des Tages bzw. der Woche kommt. Ältere als 14 Tage löschen (geplanter Job). Grösse begrenzen (z. B. max. 64 KB).
- **Bonus Sicherheit:** Spur plausibilisieren (max. Geschwindigkeit, Endpunkt = Ziel, Dauer = gemeldete Zeit). Bei Widerspruch: Resultat ablehnen oder markieren. Bestehende Prüfungen nicht abschwächen.
- **Endpoint für die Pipeline:** `GET /api/video/daily/{date}` und `GET /api/video/endless/{week}` mit den Top 100 (Rang, Name, Zeit/Punkte, isFake, Spur falls echt, Seed). Geschützt mit einem Token (`VIDEO_API_TOKEN`, Header), nicht öffentlich.
- Tests: Unit-Tests für Kodierung und Endpoint, bestehende Tests bleiben grün.

## Phase 2 – Bot-Simulation für Fake-Fahrer

- Modul `simulateRider(seed, mapSeed, targetTime)` → Spur im gleichen Format wie Phase 1.
- Deterministisch: Seed = Datum + Fahrername.
- Der Bot fährt eine der zwei sicheren Spuren, mit leichtem Rauschen, gelegentlichen Spurwechseln an sicheren Stellen, Sprüngen auf Kickern und ab und zu einem Trick.
- Er soll seine Zielzeit (aus der Rangliste) auf ±0.3 s treffen: Geschwindigkeitsfaktor iterativ anpassen (2–4 Durchläufe). Fährt er keine Kollision?
- Für Endless: Bot auf einer eigenen Map (Seed aus Name + Woche), bis seine Punktzahl erreicht ist.
- Tests: gleiche Eingabe → gleiche Spur, Zielzeit wird getroffen, keine Kollision mit Hindernissen.

## Phase 3 – Replay- und Render-Modus im Spiel

- Versteckter Modus, z. B. `?replay=1&mode=daily&date=YYYY-MM-DD`, nur aktiv mit einem Parameter, für Spieler nicht sichtbar. Kein Einfluss auf normales Gameplay oder Bundle-Grösse in relevantem Ausmass.
- Lädt Map + 100 Spuren, spielt sie gleichzeitig ab (interpoliert zwischen Samples).
- Top 3: volles Fahrermodell mit Skin-Farbe und Namensschild. Rang 4–100: halbtransparente Ghosts als InstancedMesh.
- Tagesthema (Licht/Wetter) wie im echten Spiel. Lawine im Hintergrund.
- **Kamera-Skript:** Liste von Shots (`drone`, `chase(target)`, `highlight(segment)`, `finishSlowmo(target)`) mit Start/Ende und Zeitfaktor. Die Highlights werden automatisch gewählt: dichteste Stellen, Überholmanöver um Platz 1, Stürze vieler Ghosts, Highlights der Map.
- **Deterministischer Takt:** `window.__outskiRender = { init(config), step(dtMs), getFrame() }`. Kein requestAnimationFrame-Takt im Render-Modus.
- HUD und Overlays (Hook-Text, Zeit, Podium-Karte) können entweder im Canvas oder später in ffmpeg entstehen. Empfehlung: Podium-Karte und Zeit im Spiel (passt zum Stil), Untertitel in ffmpeg.

## Phase 4 – Pipeline (Ordner `video-pipeline/`, Node + TypeScript)

1. `fetch-data`: Daten vom Backend holen (Render-Server aufwecken, bis 90 s Timeout mit Retry).
2. `simulate`: Fehlende Spuren der Fake-Fahrer erzeugen (Phase 2).
3. `script`: Gemini erzeugt aus den Fakten (Siegername, Zeit, Abstand, Thema, Highlights, gewählter Hook) einen englischen Sprechtext. Harte Grenzen: max. ~40 Wörter, keine erfundenen Zahlen, keine Behauptungen über Spieleranzahl. Ausgabe als JSON mit Sätzen und Shot-Zuordnung. Validieren; bei Fehler oder Verstoss → Vorlagen-Fallback.
4. `tts`: Kokoro (z. B. `kokoro-js` oder Python `kokoro`), eine feste Stimme, Satz für Satz → WAV + Dauer jedes Satzes. Modell in CI cachen.
5. `render`: Playwright/Chromium headless öffnet den Replay-Modus, steppt Frame für Frame und schickt PNG/RAW-Frames per Pipe an ffmpeg. Falls 1080×1920 in CI zu langsam ist: in 720×1280 rendern und hochskalieren.
6. `compose`: ffmpeg mischt Spiel-Sounds + Stimme (Ducking), brennt Untertitel ein (ASS-Datei aus den Satzdauern), Ausgabe `.mp4` + `caption.txt`.
7. `deliver`: Telegram-Bot (`sendVideo` mit Caption). Bei Dateien über 50 MB: Bitrate senken.

CLI: `npm run video -- --type daily-result --date 2026-12-03` (auch `daily-teaser`, `endless-week`). Lokal ohne Telegram mit `--dry-run`.

## Phase 5 – GitHub Actions

- `video-render.yml`: Cron **21:30 UTC** (22:30 Winterzeit / 23:30 Sommerzeit Zürich). Rendert das Daily-Resultat für heute (Rangliste fast fertig) und den Teaser für morgen. Montags zusätzlich das Endless-Video der Vorwoche. Lädt die Videos als Workflow-Artefakt hoch (Aufbewahrung 3 Tage).
- `video-deliver.yml`: Cron **06:00 UTC** (07:00 Zürich Winterzeit). Lädt die Artefakte des letzten erfolgreichen Render-Laufs und schickt sie per Telegram.
- Hinweis: GitHub-Cron kann sich um einige Minuten verspäten, und das ist ok.
- `workflow_dispatch` mit Eingaben (Typ, Datum) für manuelle Läufe.
- Bei Fehlern: Telegram-Nachricht «Video failed: …» mit Link zum Lauf.
- Caches: npm, Playwright-Browser, Kokoro-Modell.
- **Secrets** (Silvan legt sie an): `VIDEO_API_TOKEN`, `BACKEND_URL`, `GEMINI_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`. Dasselbe `VIDEO_API_TOKEN` als Env-Variable bei Render.

## Phase 6 – Tests und Abnahme

- Bestehende CI (40+ Gameplay-Tests) bleibt grün. Der Replay-Modus hat eigene Tests.
- Snapshot-Test: Render eines kurzen Ausschnitts (2 s) mit festem Seed → Frame-Hashes stabil.
- Ein vollständiger Testlauf per `workflow_dispatch` für alle drei Typen. Videos an Silvan senden.
- **Abnahme-Checkliste:** Länge 10–20 s, Hook in den ersten 2 s, Untertitel lesbar und in der Safe Zone, Top 3 erkennbar, keine erfundenen Zahlen im Text, Stimme verständlich, Datei < 50 MB, Laufzeit der Action < 30 min.

## Anleitung für Silvan (am Ende erstellen: `docs/video-pipeline/SETUP.md`)

1. Telegram-Bot bei @BotFather erstellen, Token kopieren, dem Bot eine Nachricht schicken, Chat-ID ermitteln.
2. Gemini-API-Key bei Google AI Studio erstellen (Gratis-Kontingent).
3. Secrets in GitHub eintragen, `VIDEO_API_TOKEN` zusätzlich bei Render.
4. Ersten Lauf manuell starten.

## Reihenfolge der Branches / PRs

1. `video/phase-0-findings` (nur Doku)
2. `video/trace-recording` (Phase 1)
3. `video/bot-sim` (Phase 2)
4. `video/replay-mode` (Phase 3)
5. `video/pipeline` (Phase 4 + 5)

Jeder PR einzeln mergebar, ohne das Live-Spiel zu brechen (Push auf `main` geht automatisch live!). Nie direkt auf `main` pushen.

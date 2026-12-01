# Daily Descent – Backend

Spring Boot 3 (Java 21) für Spieler, Coins und die beiden Leaderboards.

## Starten

```bash
mvn spring-boot:run          # http://localhost:8080, Daten in ./data (H2-Datei)
mvn test                     # API-Tests
```

Produktion mit Postgres:

```bash
docker build -t daily-descent-backend .
docker run -p 8080:8080 \
  -e DB_URL=jdbc:postgresql://db:5432/dailydescent -e DB_USER=dd -e DB_PASSWORD=... \
  -e CORS_ORIGINS=https://silvanbrors.ch \
  daily-descent-backend
```

## Spiel anbinden

Im `<head>` der selbst gehosteten `index.html` vor dem Spiel-Script:

```html
<script>window.DD_API_BASE = 'https://api.silvanbrors.ch'</script>
```

Ohne diese Zeile nutzt das Spiel den Datenspeicher des Claude-Artifacts (oder nur localStorage).

## API

| Methode | Pfad | Zweck |
|---|---|---|
| POST | `/api/players` `{name}` | Spieler anlegen → `{playerId, token}` (Token nur einmal sichtbar, Client speichert ihn) |
| GET | `/api/players/me` | Name und Coins (Header `X-Player-Token`) |
| PUT | `/api/players/me` `{name}` | Namen ändern |
| POST | `/api/runs/daily` | `{key: "2026-12-01", value: zeitMs \| null, distance, coins, durationMs}` |
| POST | `/api/runs/endless` | `{key: "2026-W49", value: punkte, distance, coins, durationMs}` |
| GET | `/api/leaderboard/daily?key=2026-12-01` | Top 100, schnellste zuerst |
| GET | `/api/leaderboard/endless?key=2026-W49` | Top 100, höchste Punkte zuerst |

`value: null` beim Daily = DNF, es werden nur die Coins gutgeschrieben.

## Cheat-Schutz (Stand v0.1)

Plausibilitätsprüfungen in `RunService` / `RunRules`:

- Daily-Zeit nicht schneller als die ganze Strecke mit Höchstgeschwindigkeit, Ziel muss erreicht sein, Laufzeit ≥ Zeit
- Endless-Distanz passt zur Laufzeit, Bonuspunkte pro Meter begrenzt
- Coins pro Meter begrenzt, nur heutiger/gestriger Tag bzw. aktuelle/letzte Woche

**Nächster Schritt:** Replay-Validierung. Der Client schickt Seed + Eingaben pro Frame, der Server simuliert den Lauf nach und berechnet Zeit/Punkte selbst. Dafür muss die Physik aus `main.js` deterministisch nach Java portiert werden (fixer Zeitschritt 1/60 s ist schon so gebaut).

Noch offen: Rate-Limiting pro IP/Token, Moderation von Namen.

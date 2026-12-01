# Daily Descent – Backend

Spring Boot 3 (Java 21) for players, coins and the two leaderboards.

## Running

```bash
mvn spring-boot:run          # http://localhost:8080, data in ./data (H2 file)
mvn test                     # API tests
```

Production with Postgres:

```bash
docker build -t daily-descent-backend .
docker run -p 8080:8080 \
  -e DB_URL=jdbc:postgresql://db:5432/dailydescent -e DB_USER=dd -e DB_PASSWORD=... \
  -e CORS_ORIGINS=https://silvanbrors.ch \
  daily-descent-backend
```

## Connecting the game

In the `<head>` of the self-hosted `index.html`, before the game script:

```html
<script>window.DD_API_BASE = 'https://api.silvanbrors.ch'</script>
```

Without this line the game uses the Claude artifact storage (or only localStorage).

## API

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/players` `{name}` | Create a player → `{playerId, token}` (the token is shown only once, the client stores it) |
| GET | `/api/players/me` | Name and coins (header `X-Player-Token`) |
| PUT | `/api/players/me` `{name}` | Change name |
| POST | `/api/runs/daily` | `{key: "2026-12-01", value: timeMs \| null, distance, coins, durationMs}` |
| POST | `/api/runs/endless` | `{key: "2026-W49", value: points, distance, coins, durationMs}` |
| GET | `/api/leaderboard/daily?key=2026-12-01` | Top 100, fastest first |
| GET | `/api/leaderboard/endless?key=2026-W49` | Top 100, highest score first |

`value: null` on the daily run = DNF, only the coins are credited.

## Cheat protection (as of v0.1)

Plausibility checks in `RunService` / `RunRules`:

- Daily time no faster than the whole course at top speed, finish must be reached, run duration ≥ time
- Endless distance matches the run duration, bonus points per metre are capped
- Coins per metre are capped, only today's/yesterday's mountain or the current/last week

**Next step:** replay validation. The client sends the seed plus the inputs per frame, the server re-simulates the run and computes time/points itself. This needs the physics from `main.js` ported deterministically to Java (the fixed 1/60 s time step is already in place).

Still open: rate limiting per IP/token, moderation of names.

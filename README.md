# Daily Descent

- `game/`      – the game (Three.js), bundled into a single `dist/index.html`
- `backend/`   – Spring Boot API for players, coins and leaderboards; also serves the game (see backend/README.md)
- `rules.json` – game constants shared by game and server (version, course length, top speed)

## Run everything (like production)

```bash
docker compose up --build        # game + backend + Postgres on http://localhost:8080
```

## Develop

```bash
cd game && npm install && npm run build      # rebuild after every game change, then reload the page
cd backend && ./mvnw spring-boot:run          # http://localhost:8080, serves ../game/dist directly, H2 database in ./data
```

Without a backend (opening `dist/index.html` from any static server) the game falls back to localStorage: only your own results.

Tests: `cd backend && ./mvnw test` (needs JDK 21 as `JAVA_HOME`) and `cd game && npm test` (needs Node 20+ and Google Chrome, or `CHROME_PATH` pointing to Chromium, e.g. from `npx playwright-core install chromium`).

## Deploy

One Docker image (`docker build -t daily-descent .`) plus a Postgres database. Environment variables:

| Variable | Purpose |
|---|---|
| `DB_URL`, `DB_USER`, `DB_PASSWORD` | Postgres, e.g. `jdbc:postgresql://db:5432/dailydescent` |
| `FORWARD_HEADERS_STRATEGY=native` | when running behind a reverse proxy / platform load balancer, so rate limits see the real client IP |
| `PORT` | default 8080 |

HTTPS comes from the reverse proxy or the hosting platform. Health check: `GET /actuator/health`.

When physics or scoring change, bump `version` in `rules.json`: players with an old tab open are asked to reload and cannot submit results from the old version.

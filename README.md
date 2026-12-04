# Daily Descent

- `game/`      – the game (Three.js), bundled into a single `dist/index.html`
- `backend/`   – Spring Boot API for players, coins and leaderboards; also serves the game (see backend/README.md)
- `rules.json` – game constants shared by game and server (version, course length, top speed, daily map seed)
- `video-pipeline/` – daily short videos for TikTok / Instagram, rendered by GitHub Actions and sent via Telegram (setup: `docs/video-pipeline/SETUP.md`)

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
| `VIDEO_API_TOKEN` | optional: turns on `/api/video/**` for the daily video pipeline (long random string, same as its GitHub secret) |

HTTPS comes from the reverse proxy or the hosting platform. Health check: `GET /actuator/health`.

Build args: `ADS_CLIENT=ca-pub-…` turns on Google H5 game ads (rewarded "watch an ad and keep going" after a crash, once per run); `ADS_TEST=1` asks Google for test ads. Without `ADS_CLIENT` there are no ads (on localhost a fake 3 s test ad is shown instead). `/ads.txt` is a fixed file in `backend/src/main/resources/static/ads.txt`; keep its publisher ID in line with `ADS_CLIENT`.

### Free hosting: Render + Neon

1. **Database:** create a free project on [neon.com](https://neon.com). From its connection string `postgresql://USER:PASSWORD@HOST/DB?sslmode=require` take
   `DB_URL=jdbc:postgresql://HOST/DB?sslmode=require`, `DB_USER=USER`, `DB_PASSWORD=PASSWORD`.
2. **App:** on [render.com](https://render.com) → New → Blueprint → this repository (uses `render.yaml`), enter the three DB variables.
   Free services sleep after ~15 idle minutes; the first visit after that takes about a minute.
3. **Ads (optional):** AdSense account → add your site → apply for H5 Games Ads. Set `ADS_CLIENT` (and `ADS_TEST=1` until approved) in Render and redeploy.
   In AdSense, set up the consent message (Privacy & messaging) for visitors from the EU/UK/Switzerland, and add a privacy policy page.

When physics or scoring change, bump `version` in `rules.json`: players with an old tab open are asked to reload and cannot submit results from the old version.

# Daily Descent – Backend

Spring Boot 3 (Java 21) for players, coins and the two leaderboards. It also serves the game at `/`.

## Running

```bash
./mvnw spring-boot:run       # http://localhost:8080, data in ./data (H2 file), game from ../game/dist
./mvnw test                  # API tests
```

The Maven wrapper downloads Maven itself; it needs a JDK 21 (`JAVA_HOME`). Production: see the root README (`docker compose up --build`).

The database schema is managed by Flyway (`src/main/resources/db/migration`). Never edit a migration that has already run in production; add a new `V<n>__<what>.sql` instead. Hibernate only validates the schema.

## API

The day (`YYYY-MM-DD`) and ISO week (`YYYY-Www`) are UTC for everyone.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/runs/version` | Game version the server accepts → `{version}` |
| POST | `/api/players` `{name}` | Create a player → `{playerId, token}` (the token is shown only once, the client stores it) |
| GET | `/api/players/me` | Name and coins (header `X-Player-Token`) |
| PUT | `/api/players/me` `{name}` | Change name |
| POST | `/api/runs/start` `{mode, key, version}` | Register a run before playing → `{runId}`; `409` = outdated game version |
| POST | `/api/runs/daily` | `{runId, value: timeMs \| null, distance, coins, durationMs, trace?}` |
| POST | `/api/runs/endless` | `{runId, value: points, distance, coins, durationMs, trace?}` |
| GET | `/api/leaderboard/daily?key=2026-12-01` | Top 100, fastest first |
| GET | `/api/leaderboard/endless?key=2026-W49` | Top 100, highest score first |
| GET | `/api/video/daily/2026-12-01` | Video pipeline only (header `X-Video-Token` = `VIDEO_API_TOKEN`, otherwise 404 / 401): top 100 real riders with the traces of their best runs |
| GET | `/api/video/endless/2026-W49` | The same for an endless week |
| GET | `/actuator/health` | Health check for the hosting platform |

`value: null` = DNF, only the coins are credited.

**Run traces** (`trace`, optional): where the run went, positions at 20 Hz plus events, gzip JSON in base64, at most 64 KB
(format in `game/src/trace.js`). The server keeps the trace of each player's best run of the day / week while it is in
the top 100 (`run_trace`, deleted after 14 days) for the daily videos (`docs/VIDEO_PIPELINE_PLAN.md`). A missing or
broken trace never costs the result. A trace that contradicts its result (other map, length ≠ duration, does not reach
the finish, faster than 50 m/s, more than one revive; `TraceCheck`) is stored with a `suspect` reason and the pipeline
leaves it out. Mock riders are not stored on the server: the pipeline adds them with `game/src/mocks.js`.

## Cheat and abuse protection

- **Run sessions:** a result needs a `runId` from `/api/runs/start`. Each `runId` can be submitted once (also when rejected), within 2 hours, and the claimed run duration cannot be longer than the real time since the start.
- **Plausibility checks** (`RunService` / `RunRules`): distance matches the duration and coins per metre are capped (also for a DNF); daily time no faster than the whole course at top speed, finish reached, run duration ≥ time; endless bonus points per metre capped; only today's/yesterday's mountain or the current/last week.
- **Version check:** runs from another game version (`rules.json`) are refused.
- **Run traces:** checked against the result (see above); contradictions are logged and marked, not yet rejected.
- **Rate limits per IP** (IPv6: per /64; `RateLimitFilter`, in memory): 10 sign-ups/hour, 20 renames/hour, 300 run requests/10 min, 120 reads/min.
- **Names:** letters, digits, space, `_ . -`, 2–16 characters, no word containing an entry of `blocked-names.txt`.

**Next step:** replay validation. The client sends the inputs per frame, the server re-simulates the run with the same game code (in Node, so the physics is not written twice) and computes time/points itself. The fixed 1/60 s time step is already in place.

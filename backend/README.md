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
| GET | `/api/video/players/2026-12-04?zone=Europe/Zurich` | Same token: how many real people (not banned) submitted a run that day in that zone, midnight until now (`players`, `newPlayers`, `dailyPlayers`, `endlessPlayers`); used for the 20:00 Telegram message |
| GET | `/actuator/health` | Health check for the hosting platform |

`value: null` = DNF, only the coins are credited.

**Run traces** (`trace`, optional): where the run went, positions at 20 Hz plus events, gzip JSON in base64, at most 64 KB
(format in `game/src/trace.js`). The server keeps the trace of each player's best run of the day / week while it is in
the top 100 (`run_trace`, deleted after 14 days) for the daily videos (`docs/VIDEO_PIPELINE_PLAN.md`). A missing or
broken trace never costs the result. A trace that contradicts its result (other map, length ≠ duration, does not reach
the finish, faster than 50 m/s, more than one revive; `TraceCheck`) is stored with a `suspect` reason and the pipeline
leaves it out. Mock riders are not stored on the server: the pipeline adds them with `game/src/mocks.js`.

Static pages (`LegalController`, files in `src/main/resources/legal`): `/about`, `/impressum` and `/datenschutz` (English, also `/imprint`, `/privacy`), `/de/impressum` and `/de/datenschutz` (German).

## Data-protection requests (access, deletion)

Set `ADMIN_TOKEN` (a long random secret, e.g. `openssl rand -hex 32`) in Render. Without it these endpoints answer 404.

```bash
H="X-Admin-Token: $ADMIN_TOKEN"; B=https://outski.ch
curl -H "$H" "$B/api/admin/players?name=Silvan"          # find: id, name, banned, coins, created_at, number of results
curl -H "$H" "$B/api/admin/players/<id>"                 # export everything stored about the player (JSON) → send it to them
curl -H "$H" -X DELETE "$B/api/admin/players/<id>"       # delete the player with all results and open runs
```

Cheating:

```bash
curl -H "$H" "$B/api/admin/leaderboard/daily?key=2026-12-03&limit=30"   # incl. banned players: entry_id, time, start/finish, duration, attempts
curl -H "$H" "$B/api/admin/leaderboard/endless?key=2026-W49"
curl -H "$H" -X DELETE "$B/api/admin/scores/daily/<entry_id>"           # delete one result (also endless)
curl -H "$H" -X PUT    "$B/api/admin/players/<id>/ban"                  # hide from leaderboards, no more runs
curl -H "$H" -X DELETE "$B/api/admin/players/<id>/ban"                  # unban
```

Players see their ID in the settings menu (gear). A new table with player data must be added to `AdminController.PLAYER_TABLES`, otherwise deletion is incomplete.

## Cheat and abuse protection

The server cannot see a run, it can only check that the numbers are possible. Limits are in `application.yml` under `dd.anticheat` (`AntiCheatProperties`).

- **Run sessions:** a result needs a `runId` from `/api/runs/start` (server time is stored). A run belongs to the player who started it, is submitted once (status `OPEN` → `FINISHED`, also when rejected), within `session-ttl` (2 h). At most `max-open-runs` (3) open runs per player; a new start drops the oldest.
- **Time:** the reported run duration may be at most `clock-slack-ms` (3 s) longer and at most `max-idle-ms` (15 min: intro, tutorial in slow motion, a watched ad) shorter than the server time since the start. A daily time must be ≥ `daily-min-ms` (38 s, env `DAILY_MIN_MS`; a clean run at the speed limit takes 44.8–49.5 s depending on the map), ≤ `daily-max-ms`, not longer than the run duration, and the finish must be reached.
- **Distance, points, coins:** distance ≤ duration × top speed × `speed-factor` (1.2) + `distance-slack-m`; endless bonus ≤ `endless-bonus-per-m` (300) per metre + `endless-bonus-slack`; coins ≤ `coins-per-m` per metre + `coins-slack` (also for a DNF).
- **Day / week:** runs only for today / this week (UTC), the previous one only `key-grace` (30 min) after it ended. Other game versions (`rules.json`) are refused (409).
- **Rejections** answer `422 Run not accepted` without details and are logged as `WARN Rejected daily run … of player … (name): reason [value=…, durationMs=…, elapsedMs=…]`.
- **Banned players** (admin) are hidden from all leaderboards (and the video data) and cannot start runs (403).
- **Run traces:** checked against the result (see above); contradictions are logged and marked, not rejected.
- **Rate limits per IP** (IPv6: per /64; `RateLimitFilter`, in memory; behind Render `FORWARD_HEADERS_STRATEGY=native` takes the client IP from `X-Forwarded-For`): 10 sign-ups/hour, 20 renames/hour, 300 run requests/10 min, 120 reads/min, 30 admin requests/10 min.
- **Names:** letters, digits, space, `_ . -`, 2–16 characters, no word containing an entry of `blocked-names.txt`.

**Next step:** replay validation. The client sends the inputs per frame, the server re-simulates the run with the same game code (in Node, so the physics is not written twice) and computes time/points itself. The fixed 1/60 s time step is already in place.

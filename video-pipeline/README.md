# Outski video pipeline

Short vertical videos (1080×1920, 30 fps, H.264, 12–18 s) from the game, every day. Plan: `docs/VIDEO_PIPELINE_PLAN.md`, setup: `docs/video-pipeline/SETUP.md`.

```bash
npm install
npm run video -- --type race-recap --offline --dry-run       # mock riders only, no Telegram → out/<date>/
npm run video -- --type room --date 2026-12-08               # the race room video of that day; needs BACKEND_URL + VIDEO_API_TOKEN, sends if TELEGRAM_* are set
npm run video -- --type endless-tricks                        # the week of yesterday
npm run deliver -- out/2026-12-03                             # send every mp4 in a folder (with its .txt caption)
npm test && npm run typecheck
```

## The videos

The morning run (06:00 Zurich, sent at 07:00) renders three, on Mondays four. The shows live in `game/src/shows.js`.

| Type | When | What | Cameras |
|---|---|---|---|
| `race-recap` | daily, yesterday's board | the pack, the winner's line, their biggest air, the finish, the podium | top-down, side dolly, bullet-time orbit, POV of the second, finish cam |
| `mountain-pov` | daily, today's mountain | a run from the helmet, the day's pieces, the biggest air, yesterday's best | crane in, POV, orbit, finish cam |
| `room` | daily, today's mountain | multiplayer, taking turns by date: `room-race` (6 riders, countdown, live standings, one crash), `room-duel` (1 v 1 split screen with the live gap), `room-photo` (4 riders, frozen photo finish) | gate, top-down, chase, drone over the crash, pack, split screen, photo-finish cam |
| `endless-tricks` | Mondays, last week | the endless top 3, each trick in bullet time | side dolly, orbit |

The race room videos are **staged**: rooms are live and not recorded, so the riders are made-up riders of the day (`mocks.js`, never real players) riding as bots on today's mountain, with finishing times close together. The crash is a real crash in the game's physics (`simulateCrash` in `bot.js`). The voice-over is told not to call them real people.

**Stashed** (since 2026-12-08): the first three videos `daily-result`, `daily-teaser`, `endless-week` (planned in `game/src/replay.js`). They still render by hand (`--type daily-result`, or the workflow's type choice) but are not in the morning run any more.

| Step | Where | What |
|---|---|---|
| fetch-data | `board.ts` | wakes the backend (Render sleeps), `GET /api/video/{daily\|endless}/{key}` (header `X-Video-Token`), adds the mock riders with `game/src/mocks.js` (bundled for Node) exactly as the game does |
| simulate | `game.ts` → `game/src/bot.js` | a bot ride in the real physics for every rider without a trace (mocks, real riders on old versions or with a suspect trace) |
| plan | `game/src/replay.js` | camera script, highlights and the facts of the video |
| script | `script.ts` | hook (rotating), Gemini writes the rest from the facts; checked (≤ 40 words, no number outside the facts, no player counts, outski.ch at the end), else templates |
| tts | `tts.ts` | Kokoro 82M (q8, CPU), voice `am_michael` (`KOKORO_VOICE`), sentence by sentence; timeline and subtitles from the sentence lengths |
| render | `game.ts` | headless Chrome (SwiftShader without GPU) steps `?replay=1` frame by frame; screenshots (canvas + HTML overlays: hook, subtitles, cards) at 720×1280 |
| compose | `compose.ts` | ffmpeg (`ffmpeg-static`): scale to 1080×1920, wind and ski sounds made by ffmpeg ducked under the voice, AAC; over 50 MB re-encoded smaller |
| checks | `checks.ts` | the acceptance checklist of the plan; a failed hard check fails the run |
| deliver | `telegram.ts` | `sendVideo` with the caption suggestion and hashtags |

Environment: `BACKEND_URL`, `VIDEO_API_TOKEN`, `GEMINI_API_KEY` (optional), `GEMINI_MODEL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `KOKORO_VOICE`, `CHROME_PATH`, `GPU=1` (use the real GPU locally: much faster), `FFMPEG_PATH`.

Subtitles and the hook text are drawn by the game (HTML overlays in the game's font) instead of ffmpeg: the voice is made before the frames, so its timings are known when rendering.

Measured on a GitHub runner (2 cores, no GPU, run 47156984112, mock riders only): daily-result 12.7 min (60 bots in 90 s, 486 frames at ~1.28 s), daily-teaser 4.5 min, endless-week 15 min (3 bots over 10-22 km in 74 s). One job per video, so each stays well under 30 minutes.

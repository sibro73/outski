# Outski video pipeline

Short vertical videos (1080×1920, 30 fps, H.264, 12–18 s) from the game, every day. Plan: `docs/VIDEO_PIPELINE_PLAN.md`, setup: `docs/video-pipeline/SETUP.md`.

```bash
npm install
npm run video -- --type daily-result --offline --dry-run     # mock riders only, no Telegram → out/<date>/
npm run video -- --type daily-teaser --date 2026-12-04       # needs BACKEND_URL + VIDEO_API_TOKEN, sends if TELEGRAM_* are set
npm run video -- --type endless-week                          # the week of yesterday
npm run deliver -- out/2026-12-03                             # send every mp4 in a folder (with its .txt caption)
npm test && npm run typecheck
```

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

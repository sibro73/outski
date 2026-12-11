# Scheduler (Cloudflare Worker)

Starts the daily GitHub workflows on time and posts the videos to Instagram. GitHub's own `schedule:` ran hours late (the 07:00 videos came at 16:00), so the workflows only have `workflow_dispatch` and this Worker starts them:

| Zurich time | What |
|---|---|
| 06:00 | `video-render.yml` (morning run: recap of yesterday, POV and race room of today, Mondays the endless tricks). Each render job uploads its video to this Worker (KV, kept 4 days) |
| 07:00 | `video-deliver.yml` (sends the videos to Telegram; waits if rendering is still running) and `daily-players.yml` (real players of yesterday) |
| 08:00 | Instagram Reel: `mountain-pov` (today's mountain) |
| 12:00 | Instagram Reel: `race-recap` (yesterday's winner) |
| 18:00 | Instagram Reel: `room` (race room video) |

Cron trigger `0 * * * *` (every hour, UTC); the Worker looks at the time in Zurich, so summer and winter time both work. The posting plan is `POSTS` in `worker.js`.

Instagram: when a video is not there yet at its hour, the next hours try again (until 22:00); a missed slot is caught up. A post that fails is tried at most 3 times a day, each failure is sent to Telegram (when the Telegram secrets are set). Instagram fetches the video from `https://outski-scheduler.silvan-brors.workers.dev/v/<day>/<slot>.mp4`.

Tests: `node --test scheduler/worker.test.mjs`.

## Setup

1. GitHub → *Settings* → *Developer settings* → *Fine-grained tokens* → *Generate new token*: repository `sibro73/outski` only, permission **Actions: Read and write**, expiry as long as possible.
2. Cloudflare Worker `outski-scheduler` with `worker.js`, cron trigger `0 * * * *`, secret `GITHUB_TOKEN` = the token.
3. KV namespace `outski-videos`, bound to the Worker as `VIDEOS`.
4. A random `UPLOAD_TOKEN` (e.g. `openssl rand -hex 32`): as a secret of the Worker **and** as a GitHub repo secret `UPLOAD_TOKEN`.
5. Optional: `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` as Worker secrets (a message when an Instagram post fails).

When the GitHub token expires, the jobs stop: create a new one and replace the secret.

## Instagram (once)

Uses the *Instagram API with Instagram Login*: no Facebook Page needed.

1. Instagram app → *Settings* → *Account type and tools* → **Switch to professional account** (Creator or Business).
2. [developers.facebook.com](https://developers.facebook.com/apps) → *Create app* → use case **Manage messaging & content on Instagram** → app type *Business*.
3. In the app: *Instagram* → *API setup with Instagram login* → *Generate access tokens* → **Add account** → log in with the Outski Instagram account and allow it. Permissions needed: `instagram_business_basic`, `instagram_business_content_publish`.
4. Click **Generate token** next to the account and copy it (a long-lived token, 60 days).
5. Put it into the Worker as secret **`IG_TOKEN`**. The Worker refreshes it every week and keeps the newest one in KV (`ig:token`), so it does not run out as long as the Worker posts at least every few weeks.

The app can stay in development mode: it only posts to your own account, which is the one that added itself in step 3. Limit: 100 posts per 24 hours.

If posting stops with a token error (for example after a password change): repeat steps 3–5; a new `IG_TOKEN` replaces the kept one.

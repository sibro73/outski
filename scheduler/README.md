# Scheduler (Cloudflare Worker)

Starts the daily GitHub workflows on time. GitHub's own `schedule:` ran hours late (the 07:00 videos came at 16:00), so the workflows only have `workflow_dispatch` and this Worker starts them:

| Zurich time | Workflow |
|---|---|
| 06:00 | `video-render.yml` (morning run: recap of yesterday, POV and race room of today, Mondays the endless tricks) |
| 07:00 | `video-deliver.yml` (sends the videos; waits if rendering is still running) and `daily-players.yml` (real players of yesterday) |

Cron trigger `0 * * * *` (every hour, UTC); the Worker looks at the time in Zurich, so summer and winter time both work.

## Setup

1. GitHub → *Settings* → *Developer settings* → *Fine-grained tokens* → *Generate new token*: repository `sibro73/outski` only, permission **Actions: Read and write**, expiry as long as possible.
2. Cloudflare Worker `outski-scheduler` with `worker.js`, cron trigger `0 * * * *`, secret `GITHUB_TOKEN` = the token.

When the token expires, the jobs stop: create a new one and replace the secret.

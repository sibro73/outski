# Outski on CrazyGames

## Upload form
| Field | Value |
|---|---|
| Game name | `Outski` |
| Game engine | HTML5 |
| Files | contents of `game/dist-crazygames/` after `cd game && npm run build:crazygames` (index.html, fonts/, icons) |
| Progress save | Yes, using LocalStorage |
| Mobile | yes · Multiplayer: no · SDK muting: no |

The CrazyGames build has no Google ads (not allowed there), hides the about / imprint / privacy links and talks to the
backend at https://outski.ch (`API_BASE=… npm run build:crazygames` for another one). The backend allows requests from
`*.crazygames.com` (`dd.cors.allowed-origin-patterns`, env `CORS_ORIGIN_PATTERNS`).

**Updates:** every new `rules.json` version (new daily map) makes the CrazyGames copy outdated until a new build is
uploaded and approved: its results are refused (409) and the game says "New version available". Upload first, then deploy.

## Covers (in this folder)
`outski-landscape-1920x1080.png`, `outski-portrait-800x1200.png`, `outski-square-800x800.png`: a scene of the game
with the title, as CrazyGames asks (no border, no text but the title, no logos).

## Preview videos
`outski-preview-1920x1080.mp4` and `outski-preview-1080x1920.mp4` (20 s, 30 fps, H.264, no audio, under 50 MB) are not
in git (too big). Make them again with `game/tools/preview-clip.mjs` (usage at the top of the file).

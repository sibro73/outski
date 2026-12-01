# Daily Descent

- `game/`    – the game (Three.js). `npm install`, then `node build.mjs` → `dist/index.html`
- `backend/` – Spring Boot API for players, coins and leaderboards (see backend/README.md)

Self-hosting: put `dist/index.html` on your web server and set `window.DD_API_BASE` to the backend URL in the `<head>`.

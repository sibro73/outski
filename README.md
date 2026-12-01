# Daily Descent

- `game/`    – Spiel (Three.js). `npm install` dann `node build.mjs` → `dist/index.html`
- `backend/` – Spring Boot API für Spieler, Coins und Leaderboards (siehe backend/README.md)

Selbst hosten: `dist/index.html` auf den Webserver legen und im `<head>` `window.DD_API_BASE` auf die Backend-URL setzen.

import { build } from 'esbuild';
import fs from 'fs';
import path from 'path';
// DEBUG=1 exposes window.__dd (used by tests/run.mjs), OUT=path changes the output file,
// ADS_CLIENT=ca-pub-… turns on Google H5 game ads (rewarded revive), ADS_TEST=1 asks for test ads.
// TARGET=crazygames (or: node build.mjs crazygames) builds the upload for CrazyGames into dist-crazygames/ (npm run build:crazygames): no Google ads
// (not allowed there), the leaderboard talks to API_BASE (default https://outski.ch, the backend allows CrazyGames
// origins, see dd.cors in application.yml), and the about / imprint / privacy links are hidden (CrazyGames shows its own).
const CG = process.env.TARGET === 'crazygames' || process.argv[2] === 'crazygames';
const out = process.env.OUT || (CG ? 'dist-crazygames/index.html' : 'dist/index.html');
const adsClient = CG ? '' : process.env.ADS_CLIENT || '';
const r = await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', write: false, target: 'es2020', define: { __DEBUG__: process.env.DEBUG ? 'true' : 'false', __ADS_CLIENT__: JSON.stringify(adsClient), __ADS_TEST__: !CG && process.env.ADS_TEST ? 'true' : 'false' } });
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
let html = fs.readFileSync('src/template.html', 'utf8').replace('/*BUNDLE*/', () => js);
if (CG) {
  const api = JSON.stringify(process.env.API_BASE || 'https://outski.ch');
  html = html.replace('</head>', () => `<script>window.DD_API_BASE=${api}</script>\n<style>.legal{display:none!important}</style>\n</head>`);
}
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
// static files next to the page (self-hosted fonts, see public/fonts/fonts.css; icons)
fs.cpSync('public', path.dirname(out), { recursive: true });
if (CG) fs.rmSync(path.join(path.dirname(out), 'og-image.jpg'), { force: true }); // only for link previews of outski.ch
console.log('ok', out, (html.length / 1024).toFixed(0) + ' KB');

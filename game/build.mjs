import { build } from 'esbuild';
import fs from 'fs';
import path from 'path';
// DEBUG=1 exposes window.__dd (used by tests/run.mjs), OUT=path changes the output file,
// ADS_CLIENT=ca-pub-… turns on Google H5 game ads (rewarded revive), ADS_TEST=1 asks for test ads
const out = process.env.OUT || 'dist/index.html';
const r = await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', write: false, target: 'es2020', define: { __DEBUG__: process.env.DEBUG ? 'true' : 'false', __ADS_CLIENT__: JSON.stringify(process.env.ADS_CLIENT || ''), __ADS_TEST__: process.env.ADS_TEST ? 'true' : 'false' } });
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = fs.readFileSync('src/template.html', 'utf8').replace('/*BUNDLE*/', () => js);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
// static files next to the page (self-hosted fonts, see public/fonts/fonts.css)
fs.cpSync('public', path.dirname(out), { recursive: true });
console.log('ok', out, (html.length / 1024).toFixed(0) + ' KB');

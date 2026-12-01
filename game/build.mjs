import { build } from 'esbuild';
import fs from 'fs';
import path from 'path';
// DEBUG=1 exposes window.__dd (used by tests/run.mjs), OUT=path changes the output file
const out = process.env.OUT || 'dist/index.html';
const r = await build({ entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', write: false, target: 'es2020', define: { __DEBUG__: process.env.DEBUG ? 'true' : 'false' } });
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = fs.readFileSync('src/template.html', 'utf8').replace('/*BUNDLE*/', () => js);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log('ok', out, (html.length / 1024).toFixed(0) + ' KB');

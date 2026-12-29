// Neue Version vorbereiten – ein Befehl statt Handarbeit:
//   node tools/release.mjs 3.7.0
// Setzt APP_VERSION (src/config.js) und VERSION (sw.js), baut die SHELL-Liste im Service Worker aus allen
// Dateien unter src/ neu und legt in CHANGELOG.md eine Überschrift an, falls sie fehlt. Danach: npm test.
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version || '')) {
  console.error('Aufruf: node tools/release.mjs <MAJOR.MINOR.PATCH>');
  process.exit(1);
}
const file = (p) => join(ROOT, p);
const edit = (p, fn) => writeFileSync(file(p), fn(readFileSync(file(p), 'utf8')));

edit('src/config.js', (s) => s.replace(/export const APP_VERSION = '[^']+';/, `export const APP_VERSION = '${version}';`));

function walk(dir) {
  return readdirSync(dir).sort().flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : (/\.(m?js)$/.test(n) ? [p] : []);
  });
}
const srcFiles = walk(file('src')).map((p) => './' + relative(ROOT, p).split('\\').join('/'));
edit('sw.js', (s) => {
  s = s.replace(/const VERSION = '[^']+';/, `const VERSION = '${version}';`);
  return s.replace(/const SHELL = \[([\s\S]*?)\];/, (_, body) => {
    const fixed = body.split('\n').map((l) => l.trim().replace(/,$/, '')).filter((l) => l && !l.startsWith("'./src/"));
    return `const SHELL = [\n${[...fixed, ...srcFiles.map((f) => `'${f}'`)].map((l) => `  ${l},`).join('\n')}\n];`;
  });
});

const today = new Date().toISOString().slice(0, 10);
edit('CHANGELOG.md', (s) => (s.includes(`## ${version} `) ? s : s.replace(/\n## /, `\n## ${version} – ${today}\n- …\n\n## `)));

console.log(`Version ${version} gesetzt, ${srcFiles.length} Dateien im Service-Worker-Cache. CHANGELOG.md ergänzen, dann npm test.`);

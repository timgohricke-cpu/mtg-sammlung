// Misst die App mit dem synthetischen Paket in Chrome (4-fach gedrosselte CPU ≈ Mittelklasse-Handy):
// Erstinstallation, Kaltstart, Karten-Ansicht, Suche, Set-Ansicht, Karte hinzufügen. Ausgabe als JSON.
// Voraussetzung: node tools/perf/gen-data.mjs, npm i --no-save playwright-core, Chrome (Pfad über CHROME=…).
import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { extname, join } from 'node:path';
const ROOT = fileURLToPath(new URL('./site', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const gz = new Map();
const server = createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
  const f = join(ROOT, p);
  if (!existsSync(f) || !statSync(f).isFile()) { res.writeHead(404); return res.end(); }
  let body = readFileSync(f); const h = { 'content-type': TYPES[extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' };
  if (/\.(json|js|mjs|css|html)$/.test(f)) { if (!gz.has(f)) gz.set(f, gzipSync(body, { level: 6 })); body = gz.get(f); h['content-encoding'] = 'gzip'; }
  res.writeHead(200, h); res.end(body);
}).listen(8111);
const LABEL = process.argv[2] || 'run';
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>' }));
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
await cdp.send('Performance.enable');
// Mittleres Handy simulieren
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.addInitScript(() => { window.__long = 0; window.__longMax = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__long += e.duration; window.__longMax = Math.max(window.__longMax, e.duration); } }).observe({ type: 'longtask', buffered: true }); });
const heap = async () => { const m = (await cdp.send('Performance.getMetrics')).metrics; return Math.round(m.find((x) => x.name === 'JSHeapUsedSize').value / 1048576); };
const long = () => page.evaluate(() => { const r = [Math.round(window.__long), Math.round(window.__longMax)]; window.__long = 0; window.__longMax = 0; return r; });
const R = {};
let t = Date.now();
await page.goto('http://127.0.0.1:8111/#/sets');
await page.waitForSelector('.pkg-banner', { timeout: 20000 });
await page.waitForSelector('.pkg-banner', { state: 'detached', timeout: 600000 });
R.install_s = (Date.now() - t) / 1000;
console.log('installed', R.install_s);
t = Date.now(); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
R.afterInstallBusy_ms = Date.now() - t; R.install_long = await long(); R.install_heapMB = await heap();
console.log(JSON.stringify(R));
t = Date.now();
await page.reload({ waitUntil: 'commit', timeout: 300000 });
await page.waitForSelector('.set-row', { timeout: 300000 });
R.coldStart_ms = Date.now() - t; R.coldStart_long = await long(); R.coldStart_heapMB = await heap();
console.log(JSON.stringify(R));
R.setRows = await page.locator('.set-row').count();
t = Date.now();
await page.evaluate((h) => { location.hash = h; }, '#/cards');
await page.waitForSelector('.tile', { timeout: 300000 });
R.cardsView_ms = Date.now() - t; R.cardsView_long = await long();
await page.click('.app-header button:has-text("Filter")');
const search = page.locator('input[aria-label="Suche"]');
await search.waitFor();
t = Date.now();
await search.fill('Card 123');
await page.waitForFunction(() => document.querySelectorAll('.tile').length > 0 && [...document.querySelectorAll('.tile')].every((x) => /123/.test(x.getAttribute('aria-label') || '')), null, { timeout: 30000 }).catch(() => {});
R.search_ms = Date.now() - t; R.search_long = await long();
await page.keyboard.press('Escape');
console.log(JSON.stringify(R));
t = Date.now();
await page.evaluate((h) => { location.hash = h; }, '#/set/s00a');
await page.waitForSelector('.tile', { timeout: 300000 });
R.setView_ms = Date.now() - t; R.setView_long = await long();
// 400 Karten eintragen (direkt über die Repository-API im Seitenkontext ist nicht zugänglich → über die Oberfläche: + auf 20 Karten)
const tiles = page.locator('.tile');
const lat = [];
for (let i = 0; i < 15; i++) {
  await tiles.nth(i).click();
  await page.waitForSelector('.panel-sheet [aria-label="Normal hinzufügen"]');
  t = Date.now();
  await page.locator('.panel-sheet [aria-label="Normal hinzufügen"]').first().click();
  await page.evaluate(() => new Promise((r) => setTimeout(() => requestAnimationFrame(() => r()), 0)));
  lat.push(Date.now() - t);
  await page.click('.panel-sheet [aria-label="Schließen"]');
}
await page.waitForTimeout(500);
R.addCopy_ms_median = lat.sort((a, b) => a - b)[7]; R.addCopy_long = await long();
t = Date.now();
await page.evaluate((h) => { location.hash = h; }, '#/sets');
await page.waitForSelector('.set-row', { timeout: 300000 });
await page.waitForFunction(() => /\d/.test(document.querySelector('.overview')?.textContent || ''));
R.backToSets_ms = Date.now() - t; R.backToSets_long = await long(); R.heapEndMB = await heap();
console.log(LABEL, JSON.stringify(R), errs.slice(0, 3));
await browser.close(); server.close();

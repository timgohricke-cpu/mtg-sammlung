// Baut das wöchentliche Kartenpaket aus den Scryfall-Massendaten ("all_cards").
// Läuft im GitHub-Workflow (.github/workflows/pages.yml). Ausgabe:
//   <out>/manifest.json   – Übersicht mit Prüfsummen (für schrittweise Updates)
//   <out>/oracle.json     – Karteninfos, einmal pro Karte (deutsch, Englisch als Ersatz)
//   <out>/sets/<code>.json – kompakte Drucke je Set
// Benutzt dieselben Module wie die App (core/model.js, core/codec.js …), damit Paket und App exakt zusammenpassen.
//
// Aufruf:  node tools/build-data.mjs --out _site/data
//          node tools/build-data.mjs --out tmp --input cards.json --sets sets.json   (offline, z. B. für Tests)
import { mkdirSync, writeFileSync, createReadStream, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { slimCard, slimSet, slimLocalized, attachLocalized } from '../src/core/model.js';
import { annotateStandard } from '../src/core/variants.js';
import { buildGroups } from '../src/core/groups.js';
import { encodeOracle, encodePrint, CODEC_VERSION } from '../src/core/codec.js';
import { PACKAGE_FORMAT } from '../src/data/package.js';

const UA = 'MTG-Sammlung-Datenpaket/1.0 (+https://github.com/timgohricke-cpu/mtg-sammlung)';
const HEADERS = { 'User-Agent': UA, Accept: 'application/json;q=0.9,*/*;q=0.8' };

/**
 * Zerlegt ein JSON-Array aus einem Stream in einzelne Objekt-Texte (ohne alles in den Speicher zu laden).
 * Beachtet Zeichenketten und Escapes, damit Klammern in Kartentexten nicht stören.
 */
export { parsedCards };

export async function* streamJsonArray(chunks) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  let buf = '';
  let collecting = false;
  for await (const chunk of chunks) {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    let start = collecting ? 0 : -1;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { inStr = true; continue; }
      if (ch === '{') {
        if (depth === 1 && !collecting) { collecting = true; start = i; }
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 1 && collecting) {
          buf += text.slice(start, i + 1);
          yield buf;
          buf = '';
          collecting = false;
          start = -1;
        }
      } else if (ch === '[' && depth === 0) {
        depth = 1;
      } else if (ch === '[' || ch === ']') {
        if (ch === '[') depth++; else depth--;
      }
    }
    if (collecting) buf += text.slice(start === -1 ? 0 : start);
  }
}

/** JSON Lines: ein Objekt pro Zeile (aktuelles Scryfall-Format "*.jsonl.gz"). */
export async function* streamJsonLines(chunks) {
  let rest = '';
  for await (const chunk of chunks) {
    const text = rest + (typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
    const lines = text.split('\n');
    rest = lines.pop();
    for (const line of lines) { const t = line.trim(); if (t.startsWith('{')) yield t; }
  }
  const t = rest.trim();
  if (t.startsWith('{')) yield t;
}

/** Utf-8-sicheres Zerlegen eines Byte-Streams in Text-Stücke. */
async function* decodeStream(stream) {
  const dec = new TextDecoder('utf-8');
  for await (const chunk of stream) yield dec.decode(chunk, { stream: true });
  const rest = dec.decode();
  if (rest) yield rest;
}

const shortHash = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/**
 * Verarbeitet Rohkarten zu Paketdaten (rein, testbar).
 * @param {AsyncIterable<object>|Iterable<object>} cards  Scryfall-Rohkarten (alle Sprachen)
 * @param {Array} rawSets  Scryfall-Sets
 */
export async function buildPackage(cards, rawSets) {
  const sets = rawSets.map(slimSet).filter(Boolean);
  const setInfo = new Map(sets.map((s) => [s.code, s]));
  const en = new Map();
  const de = new Map();
  let seen = 0;
  for await (const raw of cards) {
    seen++;
    if (!raw || !setInfo.has(String(raw.set || '').toLowerCase())) continue;
    if (raw.lang === 'en') {
      const c = slimCard(raw);
      if (!c) continue;
      if (!en.has(c.set)) en.set(c.set, []);
      en.get(c.set).push(c);
    } else if (raw.lang === 'de') {
      const l = slimLocalized(raw);
      if (!l) continue;
      if (!de.has(l.set)) de.set(l.set, []);
      de.get(l.set).push(l);
    }
  }
  const all = [];
  for (const [code, prints] of en) {
    attachLocalized(prints, de.get(code) || []);
    annotateStandard(prints);
    all.push(...prints);
  }
  // Pro Karte: Sets, frühestes Erscheinen und globaler Standarddruck (bevorzugt mit deutscher Version)
  const oracle = buildGroups(all, 'global').map((g) => {
    const base = g.prints.find((p) => p.de && (p.de.name || p.de.text)) || g.standard;
    return encodeOracle(base, { sets: g.sets.sort(), rel: g.released, sp: encodePrint(g.standard) });
  }).sort((a, b) => a.identity.localeCompare(b.identity));
  const setFiles = [];
  for (const s of sets) {
    const prints = en.get(s.code);
    if (!prints || !prints.length) continue;
    setFiles.push({ set: s, prints: prints.map(encodePrint).sort((a, b) => a.id.localeCompare(b.id)) });
  }
  return { sets, oracle, setFiles, stats: { seen, prints: all.length, cards: oracle.length, german: all.filter((p) => p.de).length } };
}

/** Schreibt Paketdateien und Manifest. */
export function writePackage(out, pkg, generatedAt = new Date().toISOString()) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, 'sets'), { recursive: true });
  const oracleText = JSON.stringify({ records: pkg.oracle });
  writeFileSync(join(out, 'oracle.json'), oracleText);
  const entries = [];
  for (const f of pkg.setFiles) {
    const text = JSON.stringify({ set: f.set.code, prints: f.prints });
    const file = `sets/${f.set.code}.json`;
    writeFileSync(join(out, file), text);
    entries.push({ ...f.set, file, hash: shortHash(text), bytes: Buffer.byteLength(text), prints: f.prints.length });
  }
  const manifest = {
    format: PACKAGE_FORMAT, codec: CODEC_VERSION, generatedAt,
    source: 'Scryfall (scryfall.com) – Kartendaten ™ & © Wizards of the Coast',
    oracle: { file: 'oracle.json', hash: shortHash(oracleText), bytes: Buffer.byteLength(oracleText), count: pkg.oracle.length },
    sets: entries,
    stats: pkg.stats,
  };
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest));
  return manifest;
}

async function getJson(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function* parsedCards(textChunks, lines = false) {
  for await (const objText of (lines ? streamJsonLines(textChunks) : streamJsonArray(textChunks))) {
    // Schneller Vorfilter: nur Englisch und Deutsch parsen
    if (!/"lang"\s*:\s*"(?:en|de)"/.test(objText)) continue;
    try { yield JSON.parse(objText); } catch { /* defekter Eintrag – überspringen */ }
  }
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => (a.startsWith('--') ? [...acc, [a.slice(2), arr[i + 1]]] : acc), []));
  const out = resolve(args.out || '_site/data');
  const started = Date.now();
  const rawSets = args.sets ? JSON.parse(readFileSync(args.sets, 'utf8')).data : (await getJson('https://api.scryfall.com/sets')).data;
  let chunks;
  let lines = false;
  if (args.input) {
    chunks = decodeStream(createReadStream(args.input));
    lines = /\.jsonl$/.test(args.input);
  } else {
    const bulk = await getJson('https://api.scryfall.com/bulk-data');
    const list = Array.isArray(bulk.data) ? bulk.data : [];
    console.log('Massendaten bei Scryfall:', list.map((b) => `${b.type} → ${b.download_uri} (${Math.round((b.size || 0) / 1048576)} MB)`).join(' | '));
    let all = list.find((b) => b.type === 'all_cards');
    if (all) console.log('all_cards-Eintrag:', JSON.stringify(all).slice(0, 800));
    // Falls der Listeneintrag keinen Download-Link enthält: Detailseite des Eintrags abrufen.
    if (all && !all.download_uri && /^https:\/\/api\.scryfall\.com\//.test(String(all.uri))) {
      all = { ...all, ...(await getJson(all.uri)) };
      console.log('all_cards-Details:', JSON.stringify(all).slice(0, 800));
    }
    const link = all && (all.jsonl_download_uri || all.download_uri);
    if (!link || !/^https:\/\/([a-z0-9-]+\.)*scryfall\.(io|com)\//.test(String(link))) throw new Error('all_cards nicht gefunden');
    all.download_uri = link;
    all.size = all.size || all.compressed_size;
    console.log(`Lade ${all.download_uri} (${Math.round(all.size / 1048576)} MB, Stand ${all.updated_at})`);
    const res = await fetch(all.download_uri, { headers: { 'User-Agent': UA } });
    if (!res.ok || !res.body) throw new Error('Download fehlgeschlagen: ' + res.status);
    let body = res.body;
    // .json.gz ohne Content-Encoding: selbst entpacken
    if (/\.gz$/.test(all.download_uri) && !/gzip/.test(res.headers.get('content-encoding') || '')) body = body.pipeThrough(new DecompressionStream('gzip'));
    chunks = decodeStream(body);
    lines = /\.jsonl(\.gz)?$/.test(all.download_uri);
  }
  const pkg = await buildPackage(parsedCards(chunks, lines), rawSets);
  const manifest = writePackage(out, pkg);
  const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
  const total = manifest.oracle.bytes + manifest.sets.reduce((s, e) => s + e.bytes, 0);
  console.log(`Fertig in ${Math.round((Date.now() - started) / 1000)} s: ${pkg.stats.cards} Karten, ${pkg.stats.prints} Drucke (${pkg.stats.german} mit deutscher Version), ${manifest.sets.length} Sets, ${mb(total)} unkomprimiert`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err); process.exit(1); });
}


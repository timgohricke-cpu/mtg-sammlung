// Gemeinsame Testdaten und Helfer für alle Testdateien (simuliertes Scryfall, Kartenpaket, Repository, DOM).
// Vollständige Testsuite der MTG-Sammlung. Ausführen mit:  npm test   (oder: node --test tests/app.test.mjs)
// Testet alle Module: Sicherheit, Identität, Varianten, Modell, Sammlung, Gruppen, Filter, Backup/Schema,
// Scryfall-Client (mit simulierter API), Speicher (Memory + IndexedDB), Repository und die Oberfläche (jsdom).
// Es werden KEINE echten Netzwerkanfragen gestellt.
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM, VirtualConsole } from 'jsdom';
import 'fake-indexeddb/auto';

import * as config from '../src/config.js';
import * as sec from '../src/core/security.js';
import { identityKey, canonicalRulesText, cyrb53 } from '../src/core/identity.js';
import * as variants from '../src/core/variants.js';
import { slimCard, slimSet, slimLocalized, attachLocalized } from '../src/core/model.js';
import { localized, displayName, smallImage, keywordLabel } from '../src/core/i18n.js';
import { Collection, completion, totalOf, entryFromPrint } from '../src/core/collection.js';
import { buildGroups, summarize, mergeSummary } from '../src/core/groups.js';
import { applyCriteria, defaultCriteria, colorCategory, typeCategory, typeCategories, matchesColors, cmcBucket, activeFilterCount, keywordStats, STATUS_FILTERS, SORTS } from '../src/core/filters.js';
import { buildExport, parseImport, migrate } from '../src/core/schema.js';
import { createBus } from '../src/core/events.js';
import { createScryfallClient, ApiError } from '../src/data/scryfall.js';
import { MemoryAdapter, IndexedDbAdapter, STORES } from '../src/data/storage.js';
import { Repository, localDate, WEEK_MS, flattenSummary } from '../src/data/repository.js';
import * as formats from '../src/core/formats.js';
import * as decks from '../src/core/decks.js';
import * as game from '../src/core/game.js';
import { OPPONENTS, opponentLibrary } from '../src/core/opponents.js';
import * as codec from '../src/core/codec.js';
import * as basics from '../src/core/basics.js';
import * as expenses from '../src/core/expenses.js';
import * as syncCore from '../src/core/sync.js';
import { SyncService } from '../src/data/sync.js';
import { createSupabaseTransport, syncErrorMessage } from '../src/data/supabaseTransport.js';
import { FakeSyncServer } from './fakeSync.mjs';
import { colorBreakdown } from '../src/core/filters.js';
import { mergeCollections } from '../src/core/collection.js';
import { parseShare, buildShare } from '../src/core/schema.js';
import { createPackageClient, PackageError } from '../src/data/package.js';
import { banlistFromOracle } from '../src/data/repository.js';
import { buildPackage, writePackage, streamJsonArray, streamJsonLines } from '../tools/build-data.mjs';

// ============================================================================================
// Testdaten: simulierte Scryfall-Rohdaten
// ============================================================================================
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const img = (n) => ({ small: `https://cards.scryfall.io/small/front/${n}.jpg`, normal: `https://cards.scryfall.io/normal/front/${n}.jpg`, large: `https://cards.scryfall.io/large/front/${n}.jpg` });

function raw(o) {
  return {
    object: 'card', id: uuid(o.n), oracle_id: uuid(1000 + (o.oracle ?? o.n)), name: o.name, lang: 'en',
    released_at: o.released || '2024-01-01', set: o.set, set_name: o.setName || o.set.toUpperCase() + ' Set',
    collector_number: String(o.cn), rarity: o.rarity || 'common', games: o.games || ['paper', 'mtgo'],
    finishes: o.finishes || ['nonfoil', 'foil'], frame: o.frame || '2015', frame_effects: o.frameEffects,
    border_color: o.border || 'black', full_art: !!o.fullArt, promo: !!o.promo, promo_types: o.promoTypes,
    textless: false, variation: false, booster: true, layout: o.layout || 'normal', artist: 'Test Artist',
    mana_cost: 'mana' in o ? o.mana : '{R}', cmc: o.cmc ?? 1, type_line: 'type' in o ? o.type : 'Instant', oracle_text: 'text' in o ? o.text : '',
    colors: o.colors || ['R'], color_identity: o.colors || ['R'], power: o.power, toughness: o.toughness,
    image_uris: o.noImage ? undefined : img(o.n), card_faces: o.faces, keywords: o.keywords || [],
    produced_mana: o.produces,
    legalities: { standard: 'legal', pioneer: 'legal', modern: 'legal', legacy: 'legal', vintage: 'legal', commander: 'legal', pauper: (o.rarity || 'common') === 'common' ? 'legal' : 'not_legal', alchemy: 'legal', ...(o.legal || {}) },
    prices: { eur: o.eur ?? '0.50', eur_foil: o.eurFoil ?? '2.00', usd: '0.60', usd_foil: '2.50' },
    scryfall_uri: `https://scryfall.com/card/${o.set}/${o.cn}/x`,
  };
}

const BOLT = 'Lightning Bolt deals 3 damage to any target.';
const RAW_CARDS = [
  // Set AAA (Erweiterung 2024)
  raw({ n: 1, oracle: 1, name: 'Lightning Bolt', set: 'aaa', cn: 1, text: BOLT, rarity: 'uncommon', released: '2024-02-01' }),
  raw({ n: 2, oracle: 1, name: 'Lightning Bolt', set: 'aaa', cn: 301, text: BOLT, rarity: 'uncommon', border: 'borderless', frameEffects: ['showcase'], released: '2024-02-01', eur: '5.00', eurFoil: '12.00' }),
  raw({ n: 3, name: 'Grizzly Bears', set: 'aaa', cn: 2, text: '', type: 'Legendary Creature — Bear', keywords: ['Vigilance'], mana: '{1}{G}', cmc: 2, colors: ['G'], power: '2', toughness: '2', released: '2024-02-01' }),
  raw({ n: 4, name: 'Counterspell', set: 'aaa', cn: 3, text: 'Counter target spell.', mana: '{U}{U}', cmc: 2, colors: ['U'], rarity: 'rare', released: '2024-02-01', eur: '3.00', legal: { modern: 'not_legal', vintage: 'restricted' } }),
  raw({ n: 5, name: 'Forest', set: 'aaa', cn: 280, text: '({T}: Add {G}.)', type: 'Basic Land — Forest', mana: '', cmc: 0, colors: [], released: '2024-02-01', eur: '0.05', produces: ['G'] }),
  raw({ n: 6, name: 'Boros Charm', set: 'aaa', cn: 4, text: 'Choose one —', type: 'Instant', mana: '{R}{W}', cmc: 2, colors: ['R', 'W'], rarity: 'mythic', released: '2024-02-01' }),
  raw({ n: 7, name: 'Delver of Secrets // Insectile Aberration', set: 'aaa', cn: 5, layout: 'transform', noImage: true, colors: ['U'], released: '2024-02-01', keywords: ['Transform', 'Flying'],
    text: undefined, type: undefined, mana: undefined,
    faces: [
      { object: 'card_face', name: 'Delver of Secrets', mana_cost: '{U}', type_line: 'Creature — Human Wizard', oracle_text: 'At the beginning of your upkeep, look at the top card.', power: '1', toughness: '1', image_uris: img(7) },
      { object: 'card_face', name: 'Insectile Aberration', mana_cost: '', type_line: 'Creature — Human Insect', oracle_text: 'Flying', power: '3', toughness: '2', image_uris: img(70) },
    ] }),
  // Set BBB (Masters 2025): Lightning Bolt mit identischem Text, plus "Lightning Bolt" mit abweichendem Text
  raw({ n: 10, oracle: 1, name: 'Lightning Bolt', set: 'bbb', cn: 10, text: BOLT, rarity: 'common', released: '2025-05-01', setName: 'BBB Masters' }),
  raw({ n: 11, oracle: 1, name: 'Lightning Bolt', set: 'bbb', cn: 11, text: BOLT, rarity: 'common', fullArt: true, promoTypes: ['serialized'], released: '2025-05-01', setName: 'BBB Masters', eur: '400' }),
  raw({ n: 12, oracle: 12, name: 'Lightning Bolt', set: 'bbb', cn: 12, text: 'Lightning Bolt deals 3 damage to target creature or player.', rarity: 'common', released: '2025-05-01', setName: 'BBB Masters' }),
  raw({ n: 13, name: 'Counterspell', set: 'bbb', cn: 13, text: 'Counter target spell.', mana: '{U}{U}', cmc: 2, colors: ['U'], rarity: 'uncommon', released: '2025-05-01', setName: 'BBB Masters' , legal: { modern: 'not_legal', vintage: 'restricted' } }),
  // Nur digital – darf nie erscheinen
  raw({ n: 20, name: 'Digital Thing', set: 'bbb', cn: 99, games: ['arena'], released: '2025-05-01' }),
  // Token-Set
  raw({ n: 30, name: 'Goblin', set: 'tok', cn: 1, type: 'Token Creature — Goblin', released: '2024-02-01' }),
];

/** Deutsche Drucke (nur für Set AAA – BBB hat keine deutsche Version). */
function rawDe(o) {
  const en = RAW_CARDS.find((c) => c.id === uuid(o.en));
  return {
    object: 'card', id: uuid(500 + o.en), oracle_id: en.oracle_id, name: en.name, lang: 'de', set: en.set,
    collector_number: en.collector_number, printed_name: o.name, printed_type_line: o.type, printed_text: o.text,
    image_status: o.imageStatus || 'highres_scan', image_uris: o.faces ? undefined : img(500 + o.en), card_faces: o.faces,
    games: ['paper'], prices: { eur: null },
  };
}
const RAW_DE = [
  rawDe({ en: 1, name: 'Blitzschlag', type: 'Spontanzauber', text: 'Blitzschlag fügt einem Ziel deiner Wahl 3 Schadenspunkte zu.' }),
  rawDe({ en: 2, name: 'Blitzschlag', type: 'Spontanzauber', text: 'Blitzschlag fügt einem Ziel deiner Wahl 3 Schadenspunkte zu.' }),
  rawDe({ en: 3, name: 'Grizzlybären', type: 'Legendäre Kreatur — Bär', text: '', imageStatus: 'missing' }),
  rawDe({ en: 4, name: 'Gegenzauber', type: 'Spontanzauber', text: 'Neutralisiere einen Zauberspruch deiner Wahl.' }),
  rawDe({ en: 7, faces: [
    { object: 'card_face', name: 'Delver of Secrets', printed_name: 'Delver der Geheimnisse', printed_type_line: 'Kreatur — Mensch, Zauberer', printed_text: 'Zu Beginn deines Versorgungssegments …', image_uris: img(507) },
    { object: 'card_face', name: 'Insectile Aberration', printed_name: 'Insektenartige Abscheulichkeit', printed_type_line: 'Kreatur — Mensch, Insekt', printed_text: 'Fliegend', image_uris: img(570) },
  ] }),
];

/** Karten, die nur über /cards/named gefunden werden (z. B. Bilder der Testgegner). */
const EXTRA_CARDS = [raw({ n: 900, name: 'Savannah Lions', set: 'zzz', cn: 1, type: 'Creature — Cat', mana: '{W}', colors: ['W'], power: '2', toughness: '1' })];

const RAW_SETS = [
  { object: 'set', code: 'aaa', name: 'Alpha Test', set_type: 'expansion', released_at: '2024-02-01', card_count: 7, digital: false, icon_svg_uri: 'https://svgs.scryfall.io/sets/aaa.svg' },
  { object: 'set', code: 'bbb', name: 'BBB Masters', set_type: 'masters', released_at: '2025-05-01', card_count: 4, digital: false, icon_svg_uri: 'https://evil.example/x.svg' },
  { object: 'set', code: 'tok', name: 'Alpha Tokens', set_type: 'token', released_at: '2024-02-01', card_count: 1, digital: false, parent_set_code: 'aaa' },
  { object: 'set', code: 'ddd', name: 'Digital Only', set_type: 'alchemy', released_at: '2024-03-01', card_count: 50, digital: true },
  { object: 'set', code: 'eee', name: 'Empty', set_type: 'promo', released_at: '2024-03-01', card_count: 0, digital: false },
];

/** Simulierte Scryfall-API. pageSize klein, damit Paginierung getestet wird. */
function fakeApi({ pageSize = 2, failFirst = 0, failStatus = 429, contentType = 'application/json', nextPageHost = 'api.scryfall.com', failGerman = false, bans = {}, extraSets = [] } = {}) {
  const calls = [];
  let failures = failFirst;
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    if (failures > 0) { failures--; return new Response('{}', { status: failStatus, headers: { 'content-type': 'application/json' } }); }
    const u = new URL(url);
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': contentType } });
    if (u.pathname === '/sets') return json({ object: 'list', has_more: false, data: [...RAW_SETS, ...extraSets] });
    if (u.pathname === '/cards/named') {
      const hit = [...RAW_CARDS, ...EXTRA_CARDS].find((c) => c.name === u.searchParams.get('exact'));
      return hit ? json(hit) : json({ object: 'error' }, 404);
    }
    if (u.pathname === '/cards/search') {
      const q = u.searchParams.get('q');
      const page = Number(u.searchParams.get('page') || 1);
      let hits = [];
      const e = /e:([a-z0-9]+)/.exec(q);
      const o = /oracleid:([0-9a-f-]+)/.exec(q);
      const german = /lang:de/.test(q);
      const ban = /^(banned|restricted):([a-z]+)$/.exec(q);
      if (ban) {
        const ids = new Set([...(bans[ban[2]] || []), ...RAW_CARDS.filter((c) => c.legalities[ban[2]] === ban[1]).map((c) => c.oracle_id)]);
        const data = [...ids].map((oid) => ({ object: 'card', oracle_id: oid, name: 'x' }));
        return data.length ? json({ object: 'list', has_more: false, data }) : json({ object: 'error' }, 404);
      }
      if (german && failGerman) return json({ object: 'error' }, 500);
      const pool = german ? RAW_DE : RAW_CARDS;
      if (e) hits = pool.filter((c) => c.set === e[1]);
      if (o) hits = pool.filter((c) => c.oracle_id === o[1]);
      if (hits.length === 0) return json({ object: 'error', code: 'not_found' }, 404);
      const slice = hits.slice((page - 1) * pageSize, page * pageSize);
      const hasMore = page * pageSize < hits.length;
      const next = new URL(url); next.host = nextPageHost; next.searchParams.set('page', String(page + 1));
      return json({ object: 'list', total_cards: hits.length, has_more: hasMore, next_page: hasMore ? next.toString() : undefined, data: slice });
    }
    return json({ object: 'error' }, 404);
  };
  const api = createScryfallClient({ fetchImpl, limiter: (t) => t(), sleep: async () => {} });
  return { api, calls };
}

const slim = (n) => slimCard(RAW_CARDS.find((c) => c.id === uuid(n)));
const setPrints = (code) => {
  const prints = RAW_CARDS.filter((c) => c.set === code).map(slimCard).filter(Boolean);
  attachLocalized(prints, RAW_DE.filter((c) => c.set === code).map(slimLocalized));
  return variants.annotateStandard(prints);
};

async function makeRepo(opts = {}) {
  const { api, calls } = fakeApi(opts);
  let t = Date.parse('2026-12-01T10:00:00Z');
  const repo = new Repository({ storage: new MemoryAdapter(), api, now: () => t });
  await repo.init();
  return { repo, api, calls, tick: (ms) => { t += ms; } };
}

const card = (o) => ({ identity: o.identity || 'id-' + String(o.n || 1).padStart(14, '0'), oracleId: o.oracleId || uuid(5000 + (o.n || 1)), name: o.name || 'Karte ' + o.n,
  typeLine: o.typeLine || 'Creature — Test', oracleText: o.text || '', manaCost: o.cost || '{1}', cmc: o.cmc ?? 1, colorIdentity: o.ci || [],
  rarity: o.rarity || 'common', legalities: o.legal || { standard: 'legal', modern: 'legal', commander: 'legal', vintage: 'legal', legacy: 'legal' } });

/** Baut ein Testpaket und liefert eine fetch-Funktion, die es wie GitHub Pages ausliefert. */
async function packageFixture({ cards = [...RAW_CARDS, ...RAW_DE], generatedAt = '2026-12-01T00:00:00.000Z' } = {}) {
  const files = new Map();
  const pkg = await buildPackage(cards, RAW_SETS);
  const { mkdtempSync, readFileSync, readdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'pkgfx-'));
  writePackage(dir, pkg, generatedAt);
  files.set('manifest.json', readFileSync(join(dir, 'manifest.json'), 'utf8'));
  files.set('oracle.json', readFileSync(join(dir, 'oracle.json'), 'utf8'));
  for (const f of readdirSync(join(dir, 'sets'))) files.set('sets/' + f, readFileSync(join(dir, 'sets', f), 'utf8'));
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const path = url.replace(/^\.\/data\//, '').replace(/\?.*$/, '');
    const body = files.get(path);
    return body ? new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }) : new Response('nf', { status: 404 });
  };
  return { files, calls, client: createPackageClient({ fetchImpl }) };
}

async function makePkgRepo(fx) {
  const { api, calls: apiCalls } = fakeApi();
  let t = Date.parse('2026-12-01T10:00:00Z');
  const repo = await new Repository({ storage: new MemoryAdapter(), api, pkg: fx.client, now: () => t }).init();
  return { repo, apiCalls, tick: (ms) => { t += ms; } };
}

const SERVER_UI = { url: 'https://abcdefghijklmnopqrst.supabase.co', key: 'sb_publishable_abcdefghijklmnopqrstuvwxyz' };

/** Macht ein jsdom-Fenster zum globalen Browser (für die UI-Module). */
export function domGlobals(dom) {
  for (const k of ['window', 'document', 'Node', 'HTMLElement', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle']) globalThis[k] = k === 'window' ? dom.window : dom.window[k];
  dom.window.scrollTo = () => {};
  return dom;
}

/** Neues App-Fenster (jsdom) an einer URL – als globaler Browser gesetzt. */
export function newDom(url = 'https://localhost/#/sets', virtualConsole = new VirtualConsole()) {
  return domGlobals(new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { url, virtualConsole, pretendToBeVisual: true }));
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Wartet, bis cond() wahr ist (statt fester Wartezeiten) – höchstens timeout ms. */
export async function until(cond, timeout = 2000, step = 5) {
  const end = Date.now() + timeout;
  for (;;) {
    let v; try { v = await cond(); } catch { v = false; }
    if (v) return v;
    if (Date.now() > end) throw new Error('Zeitüberschreitung beim Warten auf: ' + cond.toString().slice(0, 120));
    await sleep(step);
  }
}

export {
  config,
  test,
  describe,
  before,
  assert,
  JSDOM,
  VirtualConsole,
  sec,
  identityKey,
  canonicalRulesText,
  cyrb53,
  variants,
  slimCard,
  slimSet,
  slimLocalized,
  attachLocalized,
  localized,
  displayName,
  smallImage,
  keywordLabel,
  Collection,
  completion,
  totalOf,
  entryFromPrint,
  buildGroups,
  summarize,
  mergeSummary,
  applyCriteria,
  defaultCriteria,
  colorCategory,
  typeCategory,
  typeCategories,
  matchesColors,
  cmcBucket,
  activeFilterCount,
  keywordStats,
  STATUS_FILTERS,
  SORTS,
  buildExport,
  parseImport,
  migrate,
  createBus,
  createScryfallClient,
  ApiError,
  MemoryAdapter,
  IndexedDbAdapter,
  STORES,
  Repository,
  localDate,
  WEEK_MS,
  flattenSummary,
  formats,
  decks,
  game,
  OPPONENTS,
  opponentLibrary,
  codec,
  basics,
  expenses,
  syncCore,
  SyncService,
  createSupabaseTransport,
  syncErrorMessage,
  FakeSyncServer,
  colorBreakdown,
  mergeCollections,
  parseShare,
  buildShare,
  createPackageClient,
  PackageError,
  banlistFromOracle,
  buildPackage,
  writePackage,
  streamJsonArray,
  streamJsonLines,
  uuid,
  img,
  raw,
  BOLT,
  RAW_CARDS,
  rawDe,
  RAW_DE,
  EXTRA_CARDS,
  RAW_SETS,
  fakeApi,
  slim,
  setPrints,
  makeRepo,
  card,
  packageFixture,
  makePkgRepo,
  SERVER_UI,
};

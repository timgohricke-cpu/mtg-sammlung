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

// ============================================================================================
// 1. Sicherheit
// ============================================================================================
describe('Sicherheit', () => {
  test('isAllowedUrl akzeptiert nur HTTPS auf erlaubten Hosts', () => {
    assert.equal(sec.isAllowedApiUrl('https://api.scryfall.com/sets'), true);
    assert.equal(sec.isAllowedApiUrl('http://api.scryfall.com/sets'), false, 'kein HTTP');
    assert.equal(sec.isAllowedApiUrl('https://api.scryfall.com.evil.com/sets'), false, 'kein Subdomain-Trick');
    assert.equal(sec.isAllowedApiUrl('https://user:pw@api.scryfall.com/'), false, 'keine Zugangsdaten in URL');
    assert.equal(sec.isAllowedApiUrl('https://api.scryfall.com:8443/'), false, 'kein fremder Port');
    assert.equal(sec.isAllowedApiUrl('javascript:alert(1)'), false);
    assert.equal(sec.isAllowedApiUrl(42), false);
    assert.equal(sec.isAllowedApiUrl('https://api.scryfall.com/' + 'a'.repeat(3000)), false, 'Längenlimit');
    assert.equal(sec.isAllowedImageUrl('https://cards.scryfall.io/a.jpg'), true);
    assert.equal(sec.isAllowedImageUrl('https://api.scryfall.com/a.jpg'), false);
  });

  test('safeImageUrl gibt null für fremde Bilder', () => {
    assert.equal(sec.safeImageUrl('https://svgs.scryfall.io/x.svg'), 'https://svgs.scryfall.io/x.svg');
    assert.equal(sec.safeImageUrl('data:image/svg+xml,<svg onload=alert(1)>'), null);
    assert.equal(sec.safeImageUrl(undefined), null);
  });

  test('safeJsonParse verhindert Prototype Pollution', () => {
    const obj = sec.safeJsonParse('{"a":1,"__proto__":{"polluted":true},"b":{"constructor":{"prototype":{"x":1}}}}');
    assert.equal(obj.a, 1);
    assert.equal(({}).polluted, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(obj, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(obj.b, 'constructor'), false);
    assert.throws(() => sec.safeJsonParse(5), TypeError);
    assert.throws(() => sec.safeJsonParse('{kaputt'));
  });

  test('Validatoren für UUID, Set-Code und Sammlernummer', () => {
    assert.equal(sec.isUuid(uuid(1)), true);
    assert.equal(sec.isUuid('nicht-uuid'), false);
    assert.equal(sec.isSetCode('mh3'), true);
    assert.equal(sec.isSetCode('MH3'), false);
    assert.equal(sec.isSetCode('a b'), false);
    assert.equal(sec.isSetCode('x" or 1'), false);
    assert.equal(sec.isCollectorNumber('123a'), true);
    assert.equal(sec.isCollectorNumber('★12'), true);
    assert.equal(sec.isCollectorNumber('<script>'), false);
  });

  test('sanitizeSearch entfernt Steuerzeichen und begrenzt die Länge', () => {
    assert.equal(sec.sanitizeSearch('  Light\u0000ning \n  Bolt‮ '), 'Lightning Bolt');
    assert.equal(sec.sanitizeSearch('x'.repeat(500)).length, config.LIMITS.maxSearchLength);
    assert.equal(sec.sanitizeSearch(null), '');
  });

  test('clampInt und safeText', () => {
    assert.equal(sec.clampInt('7', 0, 10), 7);
    assert.equal(sec.clampInt(99, 0, 10), 10);
    assert.equal(sec.clampInt(-5, 0, 10), 0);
    assert.equal(sec.clampInt('abc', 0, 10), 0);
    assert.equal(sec.clampInt(3.9, 0, 10), 3);
    assert.equal(sec.safeText('abcdef', 3), 'abc');
    assert.equal(sec.safeText({}), '');
  });

  test('sha256Hex liefert bekannten Hash', async () => {
    assert.equal(await sec.sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  test('isFramed erkennt fremde Rahmen', () => {
    const self = {}; self.top = self; self.self = self;
    assert.equal(sec.isFramed(self), false);
    assert.equal(sec.isFramed({ top: {}, self: {} }), true);
    const throwing = { self: {} }; Object.defineProperty(throwing, 'top', { get() { throw new Error('cross-origin'); } });
    assert.equal(sec.isFramed(throwing), true);
  });

  test('Ratenbegrenzer hält Mindestabstand ein und arbeitet nacheinander', async () => {
    let clock = 0;
    const waits = [];
    const limiter = sec.createRateLimiter(100, () => clock, async (ms) => { waits.push(ms); clock += ms; });
    const order = [];
    await Promise.all([1, 2, 3].map((i) => limiter(async () => { order.push(i); })));
    assert.deepEqual(order, [1, 2, 3]);
    assert.deepEqual(waits, [100, 100]);
    // Fehler in einer Aufgabe blockiert die Kette nicht
    await assert.rejects(limiter(async () => { throw new Error('x'); }));
    assert.equal(await limiter(async () => 'ok'), 'ok');
  });
});

// ============================================================================================
// 2. Identität (identischer Regeltext)
// ============================================================================================
describe('Identität', () => {
  test('gleicher Regeltext in verschiedenen Sets ergibt gleiche Identität', () => {
    assert.equal(slim(1).identity, slim(10).identity);
    assert.equal(slim(1).identity, slim(2).identity, 'Variante im selben Set');
    assert.equal(slim(4).identity, slim(13).identity, 'Counterspell in AAA und BBB');
  });

  test('abweichender Text ergibt andere Identität – auch bei gleichem Namen', () => {
    assert.notEqual(slim(1).identity, slim(12).identity);
  });

  test('Normalisierung: Zeilenenden, Leerzeichen, typografische Anführungszeichen', () => {
    const a = { name: 'X', oracle_text: "Don't\r\ndo   it" };
    const b = { name: 'X', oracle_text: 'Don’t\ndo it' };
    assert.equal(identityKey(a), identityKey(b));
  });

  test('mehrseitige Karten berücksichtigen alle Seiten', () => {
    const base = RAW_CARDS.find((c) => c.id === uuid(7));
    const changed = structuredClone(base);
    changed.card_faces[1].oracle_text = 'Flying, haste';
    assert.notEqual(identityKey(base), identityKey(changed));
    assert.match(canonicalRulesText(base), /Insectile Aberration/);
  });

  test('cyrb53 ist deterministisch und Schlüssel haben festes Format', () => {
    assert.equal(cyrb53('abc'), cyrb53('abc'));
    assert.notEqual(cyrb53('abc'), cyrb53('abd'));
    assert.match(identityKey({ name: 'Y' }), /^id-[0-9a-f]{14}$/);
    assert.equal(canonicalRulesText(null), '');
  });
});

// ============================================================================================
// 3. Varianten
// ============================================================================================
describe('Varianten', () => {
  test('Tags erkennen Borderless, Showcase, Full Art, Serialisiert, Retro', () => {
    assert.deepEqual(variants.variantTags(slim(1)), []);
    assert.deepEqual(variants.variantTags(slim(2)), ['Borderless', 'Showcase']);
    assert.deepEqual(variants.variantTags(slim(11)), ['Serialisiert', 'Full Art']);
    assert.ok(variants.variantTags({ frame: '1997', released: '2023-01-01' }).includes('Retro-Rahmen'));
    assert.ok(!variants.variantTags({ frame: '1997', released: '1999-01-01' }).includes('Retro-Rahmen'));
    assert.ok(variants.variantTags({ promoTypes: ['galaxyfoil'] }).includes('Spezial-Foil'));
  });

  test('Punktwerte: besondere Drucke und Foil sind höher', () => {
    assert.equal(variants.printScore(slim(1)), 0);
    assert.ok(variants.printScore(slim(2)) > 0);
    assert.ok(variants.printScore(slim(11)) > variants.printScore(slim(2)), 'Serialisiert ist am seltensten');
    assert.ok(variants.variantScore(slim(1), 'foil') > variants.variantScore(slim(1), 'nonfoil'));
    assert.ok(variants.variantScore(slim(1), 'etched') > variants.variantScore(slim(1), 'foil'));
  });

  test('Sammlernummern werden natürlich sortiert', () => {
    const list = ['10', '2', '10a', '★1', '1'].sort(variants.compareCollectorNumbers);
    assert.deepEqual(list, ['1', '2', '10', '10a', '★1']);
  });

  test('Standarddruck je Karte und Set wird korrekt bestimmt', () => {
    const aaa = setPrints('aaa');
    assert.equal(aaa.find((p) => p.cn === '1').isStandard, true);
    assert.equal(aaa.find((p) => p.cn === '301').isStandard, false);
    assert.equal(aaa.filter((p) => p.isStandard).length, 6, 'eine Standardversion je Karte');
    assert.equal(variants.pickStandard([]), null);
  });

  test('listVariants: Druck × Finish, sortiert, mit Preis und Standardmarkierung', () => {
    const list = variants.listVariants(setPrints('aaa').filter((p) => p.name === 'Lightning Bolt'));
    assert.equal(list.length, 4);
    assert.equal(list[0].isStandardVariant, true);
    assert.equal(list[0].label, 'Normal');
    assert.deepEqual(list[0].price, { value: 0.5, currency: 'EUR' });
    assert.ok(list.every((v, i) => i === 0 || v.score >= list[i - 1].score));
  });

  test('priceFor fällt auf USD zurück, standardFinish auf erstes Finish', () => {
    assert.deepEqual(variants.priceFor({ prices: { usd: 1 } }, 'nonfoil'), { value: 1, currency: 'USD' });
    assert.equal(variants.priceFor({ prices: {} }, 'foil'), null);
    assert.equal(variants.standardFinish({ finishes: ['foil'] }), 'foil');
    assert.equal(variants.standardFinish({ finishes: ['nonfoil', 'foil'] }), 'nonfoil');
  });
});

// ============================================================================================
// 4. Datenmodell (Scryfall → schlanke Datensätze)
// ============================================================================================
describe('Datenmodell', () => {
  test('slimCard übernimmt nur geprüfte Felder', () => {
    const c = slim(1);
    assert.equal(c.name, 'Lightning Bolt');
    assert.equal(c.set, 'aaa');
    assert.equal(c.img.s, 'https://cards.scryfall.io/small/front/1.jpg');
    assert.equal(c.prices.eur, 0.5);
    assert.equal(c.scryfallUri, 'https://scryfall.com/card/aaa/1/x');
    assert.equal(c.games, undefined, 'unbekannte Felder fallen weg');
  });

  test('slimCard verwirft ungültige oder digitale Karten', () => {
    assert.equal(slimCard(null), null);
    assert.equal(slimCard({ object: 'set' }), null);
    assert.equal(slimCard({ ...RAW_CARDS[0], id: 'kaputt' }), null);
    assert.equal(slimCard({ ...RAW_CARDS[0], set: '../../x' }), null);
    assert.equal(slim(20), null, 'nur digital');
  });

  test('slimCard entfernt Bilder und Links fremder Hosts', () => {
    const evil = { ...RAW_CARDS[0], image_uris: { small: 'https://evil.example/a.jpg', normal: 'javascript:alert(1)' }, scryfall_uri: 'https://evil.example' };
    const c = slimCard(evil);
    assert.equal(c.img, null);
    assert.equal(c.scryfallUri, null);
  });

  test('slimCard: Doppelseitige Karten bekommen Vorder- und Rückseitenbild', () => {
    const c = slim(7);
    assert.equal(c.img.s, 'https://cards.scryfall.io/small/front/7.jpg');
    assert.equal(c.imgBack.s, 'https://cards.scryfall.io/small/front/70.jpg');
    assert.match(c.typeLine, /Human Wizard \/\/ Creature/);
  });

  test('slimCard begrenzt Textlängen und ungültige Preise', () => {
    const c = slimCard({ ...RAW_CARDS[0], oracle_text: 'x'.repeat(10000), prices: { eur: '-3', eur_foil: 'abc' } });
    assert.equal(c.oracleText.length, 2000);
    assert.equal(c.prices.eur, null);
    assert.equal(c.prices.eurFoil, null);
  });

  test('slimSet übernimmt nur Papier-Sets mit Karten und prüft Icons', () => {
    const sets = RAW_SETS.map(slimSet).filter(Boolean);
    assert.deepEqual(sets.map((s) => s.code), ['aaa', 'bbb', 'tok']);
    assert.equal(sets[1].icon, null, 'fremder Icon-Host entfernt');
    assert.equal(sets[2].parent, 'aaa');
    assert.equal(slimSet({ object: 'card' }), null);
  });
});

// ============================================================================================
// 5. Sammlung
// ============================================================================================
describe('Sammlung', () => {
  test('setCount / add / Entfernen bei 0', () => {
    const col = new Collection();
    const bolt = setPrints('aaa')[0];
    assert.equal(col.setCount(bolt, 'nonfoil', 0), null);
    col.add(bolt, 'nonfoil');
    col.add(bolt, 'foil', 2);
    assert.equal(col.count(bolt.id, 'nonfoil'), 1);
    assert.equal(col.count(bolt.id, 'foil'), 2);
    assert.equal(col.totalCopies(), 3);
    col.setCount(bolt, 'nonfoil', 0);
    col.setCount(bolt, 'foil', 0);
    assert.equal(col.size, 0);
  });

  test('Zählerwerte werden begrenzt, ungültige Eingaben abgelehnt', () => {
    const col = new Collection();
    const p = slim(3);
    col.setCount(p, 'nonfoil', 1e9);
    assert.equal(col.count(p.id, 'nonfoil'), config.LIMITS.maxCountPerFinish);
    col.setCount(p, 'nonfoil', -4);
    assert.equal(col.count(p.id, 'nonfoil'), 0);
    assert.throws(() => col.setCount(p, 'gold', 1), RangeError);
    assert.throws(() => col.setCount({ id: 'x' }, 'foil', 1), TypeError);
    assert.equal(new Collection([null, { id: 'kaputt' }]).size, 0);
  });

  test('Besitz gilt set-übergreifend bei identischem Text', () => {
    const col = new Collection();
    col.add(setPrints('bbb').find((p) => p.cn === '10'), 'nonfoil');
    assert.equal(col.ownsIdentity(slim(1).identity), true, 'in AAA abgehakt');
    assert.equal(col.ownsIdentity(slim(12).identity), false, 'abweichender Text bleibt offen');
  });

  test('nur Standard vs. besondere Variante', () => {
    const col = new Collection();
    const aaa = setPrints('aaa');
    const std = aaa.find((p) => p.cn === '1');
    col.add(std, 'nonfoil');
    assert.equal(col.ownsOnlyStandard(std.identity), true);
    assert.equal(col.ownsSpecial(std.identity), false);
    col.add(std, 'foil');
    assert.equal(col.ownsOnlyStandard(std.identity), false, 'Foil ist besonders');
    assert.equal(col.ownsSpecial(std.identity), true);
    assert.equal(col.ownsOnlyStandard('unbekannt'), false);
  });

  test('bestOwned liefert seltenste Variante, optional pro Set', () => {
    const col = new Collection();
    const aaa = setPrints('aaa');
    const bbb = setPrints('bbb');
    col.add(aaa.find((p) => p.cn === '1'), 'nonfoil');
    col.add(aaa.find((p) => p.cn === '301'), 'foil');
    col.add(bbb.find((p) => p.cn === '11'), 'nonfoil');
    const id = slim(1).identity;
    assert.equal(col.bestOwned(id).entry.cn, '11', 'serialisiert gewinnt global');
    const inAaa = col.bestOwned(id, 'aaa');
    assert.equal(inAaa.entry.cn, '301');
    assert.equal(inAaa.finish, 'foil');
    assert.equal(col.bestOwned(id, 'zzz'), null);
    assert.equal(col.bestOwned('nix'), null);
  });

  test('Vervollständigung zählt jede Karte nur einmal – Varianten nicht extra', () => {
    const col = new Collection();
    const aaa = setPrints('aaa');
    const groups = buildGroups(aaa, 'set');
    assert.equal(groups.length, 6);
    col.add(aaa.find((p) => p.cn === '1'), 'nonfoil');
    col.add(aaa.find((p) => p.cn === '301'), 'foil');
    assert.deepEqual(completion(groups, col), { owned: 1, total: 6, percent: 16.7 });
    assert.deepEqual(completion([], col), { owned: 0, total: 0, percent: 0 });
  });

  test('entryFromPrint und totalOf', () => {
    const e = entryFromPrint(setPrints('aaa').find((p) => p.cn === '301'));
    assert.equal(e.standard, false);
    assert.ok(e.score > 0);
    assert.equal(totalOf({ counts: { nonfoil: 1, foil: 2, etched: 3 } }), 6);
  });
});

// ============================================================================================
// 6. Gruppen & Filter
// ============================================================================================
describe('Gruppen und Filter', () => {
  const allPrints = () => [...setPrints('aaa'), ...setPrints('bbb')];

  test('buildGroups pro Set und global', () => {
    const set = buildGroups(setPrints('bbb'), 'set');
    assert.equal(set.length, 3);
    const global = buildGroups(allPrints(), 'global');
    const bolt = global.find((g) => g.identity === slim(1).identity);
    assert.deepEqual(bolt.sets.sort(), ['aaa', 'bbb']);
    assert.equal(bolt.prints.length, 4);
    assert.equal(bolt.standard.set, 'aaa', 'globaler Standard bevorzugt deutsche Version');
    assert.equal(bolt.released, '2024-02-01', 'frühestes Erscheinen');
  });

  test('summarize / mergeSummary vereinen Sets', () => {
    const a = summarize(buildGroups(setPrints('aaa'), 'set').find((g) => g.name === 'Counterspell'));
    const b = summarize(buildGroups(setPrints('bbb'), 'set').find((g) => g.name === 'Counterspell'));
    assert.equal(mergeSummary(null, a), a);
    const m = mergeSummary(a, b);
    assert.deepEqual(m.sets.sort(), ['aaa', 'bbb']);
    assert.equal(m.standard.set, 'aaa', 'Druck mit deutscher Version bevorzugt');
    assert.equal(m.released, '2024-02-01');
    assert.deepEqual(m.prints, []);
  });

  test('Farb- und Typkategorien', () => {
    const g = (o) => ({ colors: [], typeLine: '', ...o });
    assert.equal(colorCategory(g({ colors: ['R', 'W'] })), 'M');
    assert.equal(colorCategory(g({ colors: ['G'] })), 'G');
    assert.equal(colorCategory(g({ typeLine: 'Basic Land' })), 'L');
    assert.equal(colorCategory(g({ typeLine: 'Artifact' })), 'C');
    assert.equal(typeCategory(g({ typeLine: 'Creature — Bear' })), 'creature');
    assert.equal(typeCategory(g({ typeLine: 'Instant' })), 'instant');
    assert.equal(typeCategory(g({ typeLine: 'Conspiracy' })), 'other');
  });

  test('Statusfilter: fehlend, gesammelt, nur Standard, Variante', () => {
    const groups = buildGroups(setPrints('aaa'), 'set');
    const col = new Collection();
    const aaa = setPrints('aaa');
    col.add(aaa.find((p) => p.cn === '1'), 'nonfoil');
    col.add(aaa.find((p) => p.cn === '3'), 'foil');
    const names = (status) => applyCriteria(groups, { status, sort: 'name', lang: 'en' }, col).map((g) => g.name);
    assert.deepEqual(names('owned'), ['Counterspell', 'Lightning Bolt']);
    assert.equal(names('missing').length, 4);
    assert.deepEqual(names('onlyStandard'), ['Lightning Bolt']);
    assert.deepEqual(names('special'), ['Counterspell']);
    assert.equal(names('missingOrStandard').length, 5);
    assert.equal(names('all').length, 6);
    assert.equal(names('gibtsnicht').length, 6, 'unbekannter Filter = alle');
    assert.ok(Object.keys(STATUS_FILTERS).length >= 6);
  });

  test('Farbe, Seltenheit, Typ und Textsuche kombinieren', () => {
    const groups = buildGroups(setPrints('aaa'), 'set');
    const col = new Collection();
    const run = (c) => applyCriteria(groups, { lang: 'en', ...c }, col).map((g) => g.name);
    assert.deepEqual(run({ colors: ['U'] }), ['Counterspell', 'Delver of Secrets // Insectile Aberration']);
    assert.deepEqual(run({ rarities: ['mythic'] }), ['Boros Charm']);
    assert.deepEqual(run({ types: ['land'] }), ['Forest']);
    assert.deepEqual(run({ text: 'counter target' }), ['Counterspell']);
    assert.deepEqual(run({ text: 'BEAR' }), ['Grizzly Bears']);
    assert.deepEqual(run({ colors: ['U'], types: ['creature'] }), ['Delver of Secrets // Insectile Aberration']);
  });

  test('alle Sortierungen funktionieren in beide Richtungen', () => {
    const groups = buildGroups([...setPrints('aaa'), ...setPrints('bbb')], 'global');
    const col = new Collection();
    for (const key of Object.keys(SORTS)) {
      const asc = applyCriteria(groups, { sort: key, dir: 'asc', lang: 'en' }, col);
      const desc = applyCriteria(groups, { sort: key, dir: 'desc', lang: 'en' }, col);
      assert.equal(asc.length, groups.length, key);
      for (let i = 1; i < asc.length; i++) assert.ok(SORTS[key].cmp(asc[i - 1], asc[i]) <= 0, `${key} aufsteigend`);
      for (let i = 1; i < desc.length; i++) assert.ok(SORTS[key].cmp(desc[i - 1], desc[i]) >= 0, `${key} absteigend`);
    }
    const byNumber = applyCriteria(buildGroups(setPrints('aaa'), 'set'), { sort: 'number' }, col).map((g) => g.cn);
    assert.deepEqual(byNumber, ['1', '2', '3', '4', '5', '280']);
    assert.deepEqual(defaultCriteria().status, 'all');
  });
});

// ============================================================================================
// 7. Backup: Export, Import, Validierung, Migration
// ============================================================================================
describe('Backup und Schema', () => {
  const sampleEntries = () => {
    const col = new Collection();
    col.add(setPrints('aaa')[0], 'nonfoil', 2);
    col.add(setPrints('bbb')[1], 'foil', 1);
    return col.toArray();
  };

  test('Export → Import ergibt dieselben Daten', async () => {
    const doc = await buildExport({ entries: sampleEntries(), packs: [{ date: '2026-12-01', set: 'aaa', cards: [uuid(1)], ts: 1 }], settings: { imageMode: 'standard' } });
    assert.equal(doc.schema, config.EXPORT_SCHEMA_VERSION);
    assert.match(doc.checksum, /^[0-9a-f]{64}$/);
    const res = await parseImport(JSON.stringify(doc));
    assert.equal(res.ok, true);
    assert.equal(res.data.entries.length, 2);
    assert.equal(res.data.packs.length, 1);
    assert.equal(res.data.settings.imageMode, 'standard');
    assert.equal(res.data.settings.missingStyle, config.DEFAULT_SETTINGS.missingStyle);
  });

  test('manipulierte Datei wird über Prüfsumme erkannt', async () => {
    const doc = await buildExport({ entries: sampleEntries(), packs: [], settings: {} });
    doc.data.entries[0].counts.nonfoil = 999;
    const res = await parseImport(JSON.stringify(doc));
    assert.equal(res.ok, false);
    assert.match(res.errors[0], /Prüfsumme/);
  });

  test('falsche, zu große, kaputte und zu neue Dateien werden abgelehnt', async () => {
    assert.equal((await parseImport('{kaputt')).ok, false);
    assert.equal((await parseImport(JSON.stringify({ app: 'andere-app', schema: 1 }))).ok, false);
    assert.equal((await parseImport(JSON.stringify({ app: 'mtg-sammlung', schema: 99, data: {} }))).ok, false);
    assert.equal((await parseImport(JSON.stringify({ app: 'mtg-sammlung', schema: -1 }))).ok, false);
    assert.equal((await parseImport('x'.repeat(config.LIMITS.maxImportBytes + 1))).ok, false);
    assert.equal((await parseImport(undefined)).ok, false);
  });

  test('ungültige Einträge werden übersprungen und Werte bereinigt', async () => {
    const doc = { app: 'mtg-sammlung', schema: 1, data: {
      entries: [
        { id: uuid(1), identity: 'id-1', set: 'aaa', counts: { nonfoil: 5e9, foil: 'x' }, img: 'https://evil.example/a.jpg', stdFinish: 'gold' },
        { id: uuid(1), identity: 'id-1', counts: { nonfoil: 1 } }, // Duplikat
        { id: 'kaputt', identity: 'x', counts: { nonfoil: 1 } },
        { id: uuid(2), identity: '', counts: { nonfoil: 1 } },
        { id: uuid(3), identity: 'id-3', counts: { nonfoil: 0 } },
        { id: uuid(4), identity: 'id-4', set: '<b>', counts: { etched: 2 }, '__proto__': { evil: 1 } },
      ],
      packs: [{ date: 'gestern', set: 'aaa' }, { date: '2026-01-01', set: 'aaa', cards: ['x', uuid(1)] }],
      settings: { imageMode: 'hack', hiddenSetTypes: ['token', '<script>'], dailyPackGoal: 999 },
    } };
    const res = await parseImport(JSON.stringify(doc));
    assert.equal(res.ok, true);
    assert.equal(res.data.entries.length, 2);
    assert.equal(res.skipped, 4);
    const [a, b] = res.data.entries;
    assert.equal(a.counts.nonfoil, config.LIMITS.maxCountPerFinish);
    assert.equal(a.counts.foil, 0);
    assert.equal(a.img, null);
    assert.equal(a.stdFinish, 'nonfoil');
    assert.equal(b.set, 'unk');
    assert.equal(({}).evil, undefined);
    assert.equal(res.data.packs.length, 1);
    assert.deepEqual(res.data.packs[0].cards, [uuid(1)]);
    assert.equal(res.data.settings.imageMode, config.DEFAULT_SETTINGS.imageMode);
    assert.deepEqual(res.data.settings.hiddenSetTypes, ['token']);
    assert.equal(res.data.settings.dailyPackGoal, 36);
  });

  test('Migration von Formatversion 0', async () => {
    const v0 = { app: 'mtg-sammlung', schema: 0, data: { cards: { [uuid(1)]: 3 } } };
    const res = await parseImport(JSON.stringify(v0));
    assert.equal(res.ok, true);
    assert.equal(res.data.entries[0].counts.nonfoil, 3);
    assert.match(res.data.entries[0].identity, /^unbekannt:/);
    assert.throws(() => migrate({ schema: -5 }));
  });
});

// ============================================================================================
// 8. Event-Bus
// ============================================================================================
describe('Event-Bus', () => {
  test('on/emit/off und Fehler in Handlern isoliert', () => {
    const bus = createBus();
    const got = [];
    const off = bus.on('x', (v) => got.push(v));
    bus.on('x', () => { throw new Error('boom'); });
    const origErr = console.error; console.error = () => {};
    bus.emit('x', 1);
    console.error = origErr;
    off();
    bus.emit('x', 2);
    bus.emit('leer', 3);
    assert.deepEqual(got, [1]);
  });
});

// ============================================================================================
// 9. Scryfall-Client (simulierte API)
// ============================================================================================
describe('Scryfall-Client', () => {
  test('fetchSets liefert nur Papier-Sets', async () => {
    const { api, calls } = fakeApi();
    const sets = await api.fetchSets();
    assert.deepEqual(sets.map((s) => s.code), ['aaa', 'bbb', 'tok']);
    const opts = calls[0].opts;
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.referrerPolicy, 'no-referrer');
    assert.match(opts.headers.Accept, /application\/json/);
  });

  test('fetchSetCards paginiert, filtert digital und markiert Standard', async () => {
    const { api, calls } = fakeApi({ pageSize: 2 });
    const progress = [];
    const prints = await api.fetchSetCards('bbb', { onProgress: (p) => progress.push(p) });
    assert.equal(prints.length, 4, 'digitale Karte entfernt');
    assert.equal(calls.length, 4, '5 Treffer / 2 pro Seite = 3 Seiten + 1 deutsche Abfrage (keine Treffer)');
    assert.equal(progress.filter((p) => p.phase === 'en').at(-1).total, 5);
    assert.equal(progress.at(-1).phase, 'de');
    assert.equal(prints.find((p) => p.cn === '10').isStandard, true);
    assert.equal(prints.find((p) => p.cn === '11').isStandard, false);
    assert.match(calls[0].url, /include_extras=true/);
  });

  test('fetchPrintsByOracle bestimmt Standard je Set', async () => {
    const { api } = fakeApi();
    const prints = await api.fetchPrintsByOracle(uuid(1001));
    assert.equal(prints.length, 4);
    assert.equal(prints.filter((p) => p.isStandard).length, 2);
    await assert.rejects(api.fetchPrintsByOracle('kaputt'), ApiError);
  });

  test('ungültige Set-Codes werden nie an die API geschickt', async () => {
    const { api, calls } = fakeApi();
    await assert.rejects(api.fetchSetCards('x" OR 1'), /Ungültiger Set-Code/);
    assert.equal(calls.length, 0);
  });

  test('next_page auf fremdem Host wird nicht verfolgt', async () => {
    const { api, calls } = fakeApi({ pageSize: 2, nextPageHost: 'evil.example' });
    const prints = await api.fetchSetCards('aaa');
    assert.equal(calls.length, 2, 'je eine Seite Englisch und Deutsch, fremde Folgeseiten ignoriert');
    assert.equal(prints.length, 2);
  });

  test('blockierte URLs werfen sofort', async () => {
    const { api, calls } = fakeApi();
    await assert.rejects(api.getJson('https://evil.example/x'), /Allowlist/);
    assert.equal(calls.length, 0);
  });

  test('429 und 5xx werden wiederholt, danach Fehler', async () => {
    const ok = fakeApi({ failFirst: 2, failStatus: 429 });
    assert.equal((await ok.api.fetchSets()).length, 3);
    assert.equal(ok.calls.length, 3);
    const bad = fakeApi({ failFirst: 99, failStatus: 503 });
    await assert.rejects(bad.api.fetchSets(), (err) => err instanceof ApiError && err.status === 503);
    assert.equal(bad.calls.length, config.NETWORK.maxRetries + 1);
  });

  test('404 bei Suche bedeutet: keine Treffer', async () => {
    const { api } = fakeApi();
    assert.deepEqual(await api.fetchSetCards('zzz'), []);
  });

  test('falscher Content-Type und zu große Antworten werden abgelehnt', async () => {
    const { api } = fakeApi({ contentType: 'text/html' });
    await assert.rejects(api.fetchSets(), /Unerwartete Antwort/);
    const big = createScryfallClient({
      fetchImpl: async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json', 'content-length': String(config.NETWORK.maxResponseBytes + 1) } }),
      limiter: (t) => t(), sleep: async () => {},
    });
    await assert.rejects(big.fetchSets(), /zu groß/);
  });

  test('Netzwerkfehler werden wiederholt und verständlich gemeldet', async () => {
    let n = 0;
    const c = createScryfallClient({ fetchImpl: async () => { n++; throw new TypeError('Failed to fetch'); }, limiter: (t) => t(), sleep: async () => {} });
    await assert.rejects(c.fetchSets(), /Netzwerkfehler/);
    assert.equal(n, config.NETWORK.maxRetries + 1);
  });

  test('Abbrechen per AbortSignal', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const { api } = fakeApi();
    await assert.rejects(api.fetchSets(ctrl.signal), /Abgebrochen/);
  });

  test('unerwartetes Datenformat wird abgelehnt', async () => {
    const c = createScryfallClient({ fetchImpl: async () => new Response('{"object":"list","data":"nein"}', { headers: { 'content-type': 'application/json' } }), limiter: (t) => t(), sleep: async () => {} });
    await assert.rejects(c.fetchSets(), /Datenformat/);
    await assert.rejects(c.fetchSetCards('aaa'), /Datenformat/);
  });
});

// ============================================================================================
// 10. Speicher-Adapter
// ============================================================================================
for (const [name, factory] of [
  ['MemoryAdapter', async () => new MemoryAdapter()],
  ['IndexedDbAdapter', async () => IndexedDbAdapter.open(globalThis.indexedDB, 'test-' + Math.random())],
]) {
  describe(`Speicher: ${name}`, () => {
    test('CRUD, Indizes, Massenoperationen, Auto-ID', async () => {
      const db = await factory();
      const [a, b, c] = [slim(1), slim(10), slim(3)];
      await db.put('cards', a);
      await db.putMany('cards', [b, c]);
      assert.equal(await db.count('cards'), 3);
      assert.equal((await db.get('cards', a.id)).name, 'Lightning Bolt');
      assert.equal(await db.get('cards', 'gibtsnicht'), null);
      assert.equal((await db.getAllByIndex('cards', 'identity', a.identity)).length, 2);
      assert.equal((await db.getAllByIndex('cards', 'set', 'aaa')).length, 2);
      await db.deleteByIndex('cards', 'set', 'aaa');
      assert.equal(await db.count('cards'), 1);
      await db.delete('cards', b.id);
      assert.equal(await db.count('cards'), 0);
      const k1 = await db.put('packs', { date: '2026-12-01', set: 'aaa', cards: [] });
      const k2 = await db.put('packs', { date: '2026-12-01', set: 'aaa', cards: [] });
      assert.notEqual(k1, k2);
      assert.equal((await db.getAll('packs')).length, 2);
      await db.clear('packs');
      assert.equal(await db.count('packs'), 0);
    });

    test('gespeicherte Objekte sind Kopien (keine geteilten Referenzen)', async () => {
      const db = await factory();
      const v = { key: 'settings', value: { a: 1 } };
      await db.put('meta', v);
      v.value.a = 2;
      assert.equal((await db.get('meta', 'settings')).value.a, 1);
    });
  });
}

test('Speicher: alle Stores sind definiert und Memory meldet unbekannte Stores', async () => {
  assert.deepEqual(Object.keys(STORES).sort(), ['cards', 'collection', 'decks', 'expenses', 'meta', 'oracle', 'packs', 'setStatus', 'sets']);
  await assert.rejects(new MemoryAdapter().get('gibtsnicht', 1), /Unbekannter Store/);
  await assert.rejects(IndexedDbAdapter.open(null), /nicht verfügbar/);
});

// ============================================================================================
// 11. Repository (Dienstschicht)
// ============================================================================================
describe('Repository', () => {
  test('init lädt gespeicherte Einstellungen und Sammlung', async () => {
    const storage = new MemoryAdapter();
    await storage.put('meta', { key: 'settings', value: { imageMode: 'standard' } });
    await storage.put('collection', { ...entryFromPrint(slim(1)), counts: { nonfoil: 1, foil: 0, etched: 0 } });
    const repo = await new Repository({ storage, api: fakeApi().api }).init();
    assert.equal(repo.settings.imageMode, 'standard');
    assert.equal(repo.settings.missingStyle, 'grey', 'Standardwerte ergänzt');
    assert.equal(repo.collection.size, 1);
  });

  test('refreshSets nutzt Cache für 3 Tage, force lädt neu', async () => {
    const { repo, calls, tick } = await makeRepo();
    await repo.refreshSets();
    await repo.refreshSets();
    assert.equal(calls.length, 1);
    tick(4 * 24 * 3600 * 1000);
    await repo.refreshSets();
    assert.equal(calls.length, 2);
    await repo.refreshSets({ force: true });
    assert.equal(calls.length, 3);
  });

  test('visibleSets blendet Set-Typen aus und sortiert neu → alt', async () => {
    const { repo } = await makeRepo();
    await repo.refreshSets();
    assert.deepEqual(repo.visibleSets().map((s) => s.code), ['bbb', 'aaa']);
    await repo.updateSettings({ hiddenSetTypes: [] });
    assert.deepEqual(repo.visibleSets().map((s) => s.code), ['bbb', 'aaa', 'tok']);
    assert.equal(repo.getSet('aaa').name, 'Alpha Test');
    assert.equal(repo.getSet('nope'), null);
  });

  test('getSetPrints: API, dann Arbeitsspeicher, dann IndexedDB-Cache', async () => {
    const { repo, calls } = await makeRepo();
    const first = await repo.getSetPrints('aaa');
    const n = calls.length;
    assert.equal(first.length, 7);
    assert.equal(repo.isSetLoaded('aaa'), true);
    await repo.getSetPrints('aaa');
    assert.equal(calls.length, n, 'aus Arbeitsspeicher');
    repo.printCache.clear();
    const cached = await repo.getSetPrints('aaa');
    assert.equal(calls.length, n, 'aus Datenbank');
    assert.equal(cached.filter((p) => p.isStandard).length, 6);
    await repo.getSetPrints('aaa', { force: true });
    assert.ok(calls.length > n, 'force lädt neu');
    await assert.rejects(repo.getSetPrints('X Y'), /Ungültiger/);
  });

  test('Abhaken über Sets hinweg und Fortschritt je Set', async () => {
    const { repo } = await makeRepo();
    await repo.getSetPrints('aaa');
    const bbb = await repo.getSetPrints('bbb');
    assert.deepEqual(repo.completionOf('aaa'), { owned: 0, total: 6, percent: 0 });
    await repo.setCount(bbb.find((p) => p.cn === '11'), 'nonfoil', 1); // serialisierter Bolt in BBB
    assert.equal(repo.completionOf('aaa').owned, 1, 'Bolt in AAA automatisch abgehakt');
    assert.equal(repo.completionOf('bbb').owned, 1, 'Bolt mit anderem Text in BBB bleibt offen');
    assert.equal(repo.completionOf('bbb').total, 3);
    assert.equal(repo.completionOf('zzz'), null);
    assert.equal((await repo.storage.getAll('collection')).length, 1, 'gespeichert');
  });

  test('globale Zusammenfassungen und Drucke je Identität', async () => {
    const { repo } = await makeRepo();
    await repo.getSetPrints('aaa');
    await repo.getSetPrints('bbb');
    const all = await repo.getAllSummaries();
    assert.equal(all.length, 7, '6 aus AAA + abweichender Bolt aus BBB');
    const bolt = all.find((s) => s.identity === slim(1).identity);
    assert.deepEqual(bolt.sets.sort(), ['aaa', 'bbb']);
    assert.equal((await repo.printsForIdentity(slim(1).identity)).length, 4);
  });

  test('downloadAllSets lädt alle sichtbaren Sets, meldet Fortschritt und Fehler', async () => {
    const { repo } = await makeRepo();
    await repo.refreshSets();
    const progress = [];
    const res = await repo.downloadAllSets({ onProgress: (p) => progress.push(p.done) });
    assert.deepEqual(res, { done: 2, total: 2, failed: [] });
    assert.deepEqual(progress, [1, 2]);
    // Fehlerfall
    const broken = await makeRepo({ failFirst: 999, failStatus: 500 });
    broken.repo.sets = repo.sets;
    const r2 = await broken.repo.downloadAllSets();
    assert.deepEqual(r2.failed.sort(), ['aaa', 'bbb']);
    // Abbrechen
    const ctrl = new AbortController(); ctrl.abort();
    const r3 = await (await makeRepo()).repo.downloadAllSets({ signal: ctrl.signal });
    assert.equal(r3.done, 0);
  });

  test('loadAllPrintsOf ergänzt Drucke anderer Sets', async () => {
    const { repo } = await makeRepo();
    await repo.getSetPrints('aaa');
    const prints = await repo.loadAllPrintsOf(uuid(1001));
    assert.equal(prints.length, 4);
    assert.equal((await repo.printsForIdentity(slim(1).identity)).length, 4);
    assert.deepEqual(await repo.loadAllPrintsOf('kaputt'), []);
  });

  test('Booster-Verlauf und Tageszählung', async () => {
    const { repo, tick } = await makeRepo();
    await repo.addPack({ set: 'aaa', cards: [uuid(1), 'kaputt'] });
    await repo.addPack({ set: 'aaa', cards: [] });
    assert.equal((await repo.packsOn()).length, 2);
    assert.deepEqual((await repo.packsOn())[0].cards, [uuid(1)]);
    tick(24 * 3600 * 1000);
    assert.equal((await repo.packsOn()).length, 0, 'neuer Tag');
    await assert.rejects(repo.addPack({ set: '../x', cards: [] }));
    assert.equal(localDate(new Date(2026, 0, 5)), '2026-01-05');
  });

  test('Export/Import: Zusammenführen und Ersetzen', async () => {
    const a = await makeRepo();
    const prints = await a.repo.getSetPrints('aaa');
    await a.repo.setCount(prints[0], 'nonfoil', 3);
    await a.repo.addPack({ set: 'aaa', cards: [prints[0].id] });
    await a.repo.updateSettings({ imageMode: 'standard' });
    const json = await a.repo.exportJson();

    const b = await makeRepo();
    const bPrints = await b.repo.getSetPrints('aaa');
    await b.repo.setCount(bPrints[0], 'nonfoil', 5);
    await b.repo.setCount(bPrints[2], 'foil', 1);
    const merged = await b.repo.importJson(json, 'merge');
    assert.equal(merged.ok, true);
    assert.equal(b.repo.collection.count(bPrints[0].id, 'nonfoil'), 5, 'höhere Anzahl gewinnt');
    assert.equal(b.repo.collection.size, 2);
    assert.equal(b.repo.settings.imageMode, 'best', 'Merge ändert Einstellungen nicht');

    await b.repo.importJson(json, 'replace');
    assert.equal(b.repo.collection.size, 1);
    assert.equal(b.repo.collection.count(bPrints[0].id, 'nonfoil'), 3);
    assert.equal(b.repo.settings.imageMode, 'standard');
    assert.equal((await b.repo.storage.getAll('packs')).length, 1);

    assert.equal((await b.repo.importJson('müll')).ok, false);
  });

  test('alte Sicherung (v0) wird beim Laden des Sets mit Identität ergänzt', async () => {
    const { repo } = await makeRepo();
    await repo.importJson(JSON.stringify({ app: 'mtg-sammlung', schema: 0, data: { cards: { [uuid(10)]: 1 } } }));
    assert.equal(repo.collection.ownsIdentity(slim(1).identity), false);
    await repo.getSetPrints('bbb');
    assert.equal(repo.collection.ownsIdentity(slim(1).identity), true);
    assert.equal(repo.collection.get(uuid(10)).set, 'bbb');
  });

  test('clearCache behält Sammlung, wipeAll löscht alles', async () => {
    const { repo } = await makeRepo();
    await repo.refreshSets();
    const prints = await repo.getSetPrints('aaa');
    await repo.setCount(prints[0], 'nonfoil', 1);
    await repo.updateSettings({ imageMode: 'standard' });
    await repo.clearCache();
    assert.equal(repo.sets.length, 0);
    assert.equal(repo.isSetLoaded('aaa'), false);
    assert.equal(await repo.storage.count('cards'), 0);
    assert.equal(repo.collection.size, 1);
    await repo.wipeAll();
    assert.equal(repo.collection.size, 0);
    assert.equal(await repo.storage.count('collection'), 0);
    assert.equal(repo.settings.imageMode, config.DEFAULT_SETTINGS.imageMode);
  });

  test('Ereignisse werden gesendet', async () => {
    const { repo } = await makeRepo();
    const events = [];
    for (const e of ['collection', 'settings', 'set-loaded', 'packs', 'sets']) repo.bus.on(e, () => events.push(e));
    await repo.refreshSets();
    const p = await repo.getSetPrints('aaa');
    await repo.addCopy(p[0], 'foil');
    await repo.updateSettings({ dailyPackGoal: 2 });
    await repo.addPack({ set: 'aaa', cards: [] });
    for (const e of ['sets', 'set-loaded', 'collection', 'settings', 'packs']) assert.ok(events.includes(e), e);
  });
});

// ============================================================================================
// 12. Oberfläche (jsdom)
// ============================================================================================
describe('Oberfläche', () => {
  let dom;
  let ui;
  const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));

  before(async () => {
    const vc = new VirtualConsole(); // "Not implemented"-Meldungen von jsdom unterdrücken
    dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { url: 'https://localhost/#/sets', virtualConsole: vc, pretendToBeVisual: true });
    for (const k of ['window', 'document', 'Node', 'HTMLElement', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle']) {
      globalThis[k] = k === 'window' ? dom.window : dom.window[k];
    }
    dom.window.scrollTo = () => {};
    ui = {
      dom: await import('../src/ui/dom.js'),
      overlay: await import('../src/ui/components/overlay.js'),
      grid: await import('../src/ui/components/cardGrid.js'),
      filterBar: await import('../src/ui/components/filterBar.js'),
      sheet: await import('../src/ui/components/cardSheet.js'),
      app: await import('../src/ui/app.js'),
      pack: await import('../src/ui/views/packView.js'),
    };
  });

  test('h(): Text wird nie als HTML interpretiert', () => {
    const el = ui.dom.h('div', { text: '<img src=x onerror=alert(1)>' });
    assert.equal(el.children.length, 0);
    assert.equal(el.textContent, '<img src=x onerror=alert(1)>');
    const el2 = ui.dom.h('p', {}, '<b>fett</b>', 5, null, ['a', ['b']]);
    assert.equal(el2.children.length, 0);
    assert.equal(el2.textContent, '<b>fett</b>5ab');
  });

  test('h(): verbotene Attribute und unsichere URLs', () => {
    assert.throws(() => ui.dom.h('div', { onclick: 'alert(1)' }), /Inline-Eventhandler/);
    assert.throws(() => ui.dom.h('div', { innerHTML: '<b>' }), /Verboten/);
    assert.equal(ui.dom.h('a', { href: 'javascript:alert(1)' }).hasAttribute('href'), false);
    assert.equal(ui.dom.h('a', { href: 'https://evil.example' }).hasAttribute('href'), false);
    const ext = ui.dom.h('a', { href: 'https://scryfall.com/card/x' });
    assert.equal(ext.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(ext.getAttribute('target'), '_blank');
    assert.equal(ui.dom.h('a', { href: '#/set/aaa' }).getAttribute('href'), '#/set/aaa');
    assert.equal(ui.dom.h('img', { src: 'https://evil.example/x.png' }).hasAttribute('src'), false);
    assert.equal(ui.dom.h('img', { src: 'icons/icon-192.png' }).getAttribute('src'), 'icons/icon-192.png');
    assert.equal(ui.dom.h('img', { src: 'icons/../../etc.png' }).hasAttribute('src'), false);
  });

  test('h(): Klassen, Dataset, Style, Events, boolesche Attribute', () => {
    let clicked = 0;
    const el = ui.dom.h('button', { class: ['a', false, 'b'], dataset: { id: 7 }, style: { width: '50%' }, disabled: true, on: { click: () => clicked++ } });
    assert.equal(el.className, 'a b');
    assert.equal(el.dataset.id, '7');
    assert.equal(el.style.width, '50%');
    assert.equal(el.hasAttribute('disabled'), true);
    el.disabled = false; el.click();
    assert.equal(clicked, 1);
    assert.equal(ui.dom.clear(ui.dom.h('div', {}, 'x')).childNodes.length, 0);
    assert.match(ui.dom.formatPrice({ value: 2.5, currency: 'EUR' }), /2,50/);
    assert.equal(ui.dom.formatPrice(null), '–');
  });

  test('tileState: ausgegraut, seltenste Variante, anderes Set, Platzhalter', () => {
    const aaa = setPrints('aaa');
    const groups = buildGroups(aaa, 'set');
    const bolt = groups.find((g) => g.name === 'Lightning Bolt');
    const col = new Collection();
    const settings = { ...config.DEFAULT_SETTINGS };
    let s = ui.grid.tileState(bolt, col, settings, 'aaa');
    assert.equal(s.owned, false);
    assert.equal(s.img, 'https://cards.scryfall.io/small/front/501.jpg', 'deutsches Bild');
    assert.equal(s.name, 'Blitzschlag');
    const en = ui.grid.tileState(bolt, col, { ...settings, cardLanguage: 'en' }, 'aaa');
    assert.equal(en.img, 'https://cards.scryfall.io/small/front/1.jpg');
    assert.equal(en.name, 'Lightning Bolt');
    const bears = buildGroups(aaa, 'set').find((g) => g.name === 'Grizzly Bears');
    assert.equal(ui.grid.tileState(bears, col, settings, 'aaa').img, 'https://cards.scryfall.io/small/front/3.jpg', 'deutsches Bild fehlt → englisches');
    assert.equal(ui.grid.tileState(bears, col, settings, 'aaa').name, 'Grizzlybären');
    col.add(aaa.find((p) => p.cn === '301'), 'foil');
    col.add(aaa.find((p) => p.cn === '1'), 'nonfoil');
    s = ui.grid.tileState(bolt, col, settings, 'aaa');
    assert.equal(s.owned, true);
    assert.equal(s.img, 'https://cards.scryfall.io/small/front/502.jpg', 'Showcase-Foil wird gezeigt (deutsch)');
    assert.equal(s.foil, true);
    assert.equal(s.copies, 2);
    assert.equal(s.special, true);
    s = ui.grid.tileState(bolt, col, { ...settings, imageMode: 'standard' }, 'aaa');
    assert.equal(s.img, 'https://cards.scryfall.io/small/front/501.jpg', 'Standardbild erzwungen');
    // Nur in anderem Set besessen
    const bbbBolt = buildGroups(setPrints('bbb'), 'set').find((g) => g.identity === bolt.identity);
    s = ui.grid.tileState(bbbBolt, col, settings, 'bbb');
    assert.equal(s.ownedElsewhere, true);
    assert.equal(s.elsewhereSet, 'aaa');
    // Platzhalter-Modus für fehlende Karten
    assert.equal(ui.grid.tileState(bears, col, { ...settings, missingStyle: 'placeholder' }, 'aaa').placeholder, true);
  });

  test('renderTile: Klassen, Grauschleier, Abzeichen, Klick', () => {
    const g = buildGroups(setPrints('aaa'), 'set')[0];
    let opened = null;
    const missing = ui.grid.renderTile(g, { owned: false, img: g.standard.img.s, copies: 0 }, (x) => { opened = x; });
    assert.ok(missing.classList.contains('missing'));
    assert.ok(missing.querySelector('.veil'), 'Grauschleier vorhanden');
    assert.match(missing.getAttribute('aria-label'), /fehlt/);
    missing.click();
    assert.equal(opened, g);
    const owned = ui.grid.renderTile(g, { owned: true, img: g.standard.img.s, copies: 3, special: true, foil: true, elsewhereSet: 'bbb' }, () => {});
    assert.ok(owned.classList.contains('foil'));
    assert.equal(owned.querySelector('.veil'), null);
    assert.deepEqual([...owned.querySelectorAll('.badge')].map((b) => b.textContent), ['3×', '★', 'BBB']);
    const ph = ui.grid.renderTile(g, { owned: false, placeholder: true, img: null }, () => {});
    assert.equal(ph.querySelector('img'), null);
    assert.match(ph.textContent, /AAA #/);
  });

  test('cardGrid rendert in Stücken und aktualisiert einzelne Kacheln', () => {
    const base = buildGroups(setPrints('aaa'), 'set')[0];
    const many = Array.from({ length: 250 }, (_, i) => ({ ...base, identity: 'g' + i, name: 'Karte ' + i }));
    const owned = new Set();
    const grid = ui.grid.cardGrid({ groups: many, stateOf: (g) => ({ owned: owned.has(g.identity), img: base.standard.img.s, copies: 1 }), onOpen: () => {} });
    assert.equal(grid.el.querySelectorAll('.tile').length, 250, 'ohne IntersectionObserver alles');
    owned.add('g5');
    grid.update('g5');
    assert.ok(grid.el.querySelector('[data-identity="g5"]').classList.contains('owned'));
    assert.ok(grid.el.querySelector('[data-identity="g6"]').classList.contains('missing'));
    owned.add('g6');
    grid.update(null);
    assert.ok(grid.el.querySelector('[data-identity="g6"]').classList.contains('owned'));
    grid.destroy();
    const empty = ui.grid.cardGrid({ groups: [], stateOf: () => ({}), onOpen: () => {} });
    assert.match(empty.el.textContent, /Keine Karten/);
  });

  test('cardGrid mit IntersectionObserver lädt stückweise nach', () => {
    let cb = null;
    globalThis.IntersectionObserver = class { constructor(fn) { cb = fn; } observe() {} disconnect() {} };
    try {
      const base = buildGroups(setPrints('aaa'), 'set')[0];
      const many = Array.from({ length: 200 }, (_, i) => ({ ...base, identity: 'h' + i }));
      const grid = ui.grid.cardGrid({ groups: many, stateOf: () => ({ owned: false, img: null }), onOpen: () => {} });
      assert.equal(grid.renderedCount, config.LIMITS.gridChunk);
      cb([{ isIntersecting: true }]);
      assert.equal(grid.renderedCount, config.LIMITS.gridChunk * 2);
      grid.renderAll();
      assert.equal(grid.renderedCount, 200);
    } finally { delete globalThis.IntersectionObserver; }
  });

  test('Filter oben rechts: Knopf öffnet Blatt; Suche, Kartentyp, Farben, Manawert, Status, Sortierung, Zähler', async () => {
    const changes = [];
    const f = ui.filterBar.filterControl({ onChange: (c) => changes.push(c) });
    document.body.append(f.button, f.summary);
    assert.equal(f.summary.hidden, true, 'ohne Filter: alle Karten, keine Zusammenfassung');
    assert.equal(document.querySelector('.panel-sheet'), null, 'Filter nicht direkt sichtbar');
    f.button.click();
    const sheet = document.querySelector('.panel-sheet');
    const q = (sel) => sheet.querySelector(sel);
    const chip = (label) => [...sheet.querySelectorAll('.chip')].find((c) => c.textContent === label);
    // Kartentypen als Klickauswahl ganz oben (nach der Suche)
    assert.deepEqual([...sheet.querySelectorAll('.fs-group h3')].slice(0, 2).map((x) => x.textContent), ['Suche', 'Kartentyp']);
    chip('Artefakt').click(); chip('Verzauberung').click(); chip('Kreatur').click();
    assert.deepEqual(changes.at(-1).types, ['artifact', 'enchantment', 'creature']);
    chip('Verzauberung').click();
    assert.deepEqual(changes.at(-1).types, ['artifact', 'creature']);
    [...sheet.querySelectorAll('[role=radio]')].find((x) => x.textContent === 'Fehlen noch').click();
    assert.equal(changes.at(-1).status, 'missing');
    q('[aria-label="Blau"]').click();
    q('[aria-label="Mehrfarbig"]').click();
    assert.deepEqual(changes.at(-1).colors, ['U', 'M']);
    assert.equal(q('[aria-label="Blau"] img').getAttribute('src'), 'https://svgs.scryfall.io/card-symbols/U.svg');
    [...sheet.querySelectorAll('[role=radio]')].find((x) => x.dataset.mode === 'exact').click();
    assert.equal(changes.at(-1).colorMode, 'exact');
    q('[aria-label="Manawert 7+"]').click();
    q('[aria-label="Manawert 2"]').click();
    assert.deepEqual(changes.at(-1).cmc, [7, 2]);
    const sel = q('select');
    sel.value = 'price'; sel.dispatchEvent(new Event('change'));
    assert.equal(changes.at(-1).sort, 'price');
    q('[aria-label="Sortierrichtung umkehren"]').click();
    assert.equal(changes.at(-1).dir, 'desc');
    const search = q('input[aria-label="Suche"]');
    search.value = '  Bolt\u0000 '; search.dispatchEvent(new Event('input'));
    await wait(250);
    assert.equal(changes.at(-1).text, 'Bolt');
    assert.equal(sheet.querySelectorAll('option').length, Object.keys(SORTS).length - 1, '"Anzahl Sets" nur im Karten-Modus');
    assert.equal(f.button.querySelector('.filter-count').textContent, '5', 'Typ + Status + Farbe + Manawert + Suche');
    assert.equal(f.summary.hidden, false);
    assert.match(f.summary.textContent, /Bolt.*Artefakt\/Kreatur/);
    [...sheet.querySelectorAll('button')].find((x) => x.textContent === 'Fertig').click();
    assert.equal(document.querySelector('.panel-sheet'), null);
    f.summary.querySelector('.link-btn').click();
    assert.deepEqual([changes.at(-1).types, changes.at(-1).colors, changes.at(-1).text, changes.at(-1).sort], [[], [], '', 'price'], 'Zurücksetzen behält Sortierung');
    assert.equal(f.summary.hidden, true);
    f.apply({ status: 'missing' });
    assert.equal(changes.at(-1).status, 'missing');
    assert.equal(f.criteria.status, 'missing');
    f.button.remove(); f.summary.remove();
  });

  test('Filterblatt: Seltenheit, Schlüsselwörter, Sets, Zurücksetzen', async () => {
    const changes = [];
    const sets = [{ code: 'aaa', name: 'Alpha Test' }, { code: 'bbb', name: 'BBB Masters' }];
    const f = ui.filterBar.filterControl({ onChange: (c) => changes.push(c), sets, showSetSort: true });
    f.setGroups(buildGroups([...setPrints('aaa'), ...setPrints('bbb')], 'global'));
    document.body.append(f.button);
    f.button.click();
    const sheet = document.querySelector('.panel-sheet');
    const chip = (label) => [...sheet.querySelectorAll('.chip')].find((c) => c.textContent.startsWith(label));
    chip('Legendär').click();
    chip('Mythic').click();
    assert.deepEqual(changes.at(-1).rarities, ['mythic']);
    assert.ok(chip('Fliegend · 1'), 'Schlüsselwort deutsch mit Anzahl');
    chip('Fliegend').click();
    assert.deepEqual(changes.at(-1).keywords, ['Flying']);
    const kwSearch = sheet.querySelector('input[aria-label="Schlüsselwort suchen"]');
    kwSearch.value = 'wach'; kwSearch.dispatchEvent(new Event('input'));
    assert.ok(chip('Wachsamkeit'));
    assert.ok(chip('Fliegend'), 'gewählte bleiben sichtbar');
    const setSearch = sheet.querySelector('input[aria-label="Set suchen"]');
    setSearch.value = 'bbb'; setSearch.dispatchEvent(new Event('input'));
    assert.equal(sheet.querySelectorAll('.set-checks input').length, 1);
    const box = sheet.querySelector('.set-checks input');
    box.checked = true; box.dispatchEvent(new Event('change'));
    assert.deepEqual(changes.at(-1).sets, ['bbb']);
    assert.equal(f.button.querySelector('.filter-count').textContent, '4', 'Typ + Seltenheit + Schlüsselwort + Set');
    [...sheet.querySelectorAll('button')].find((b) => b.textContent === 'Alle Filter zurücksetzen').click();
    const last = changes.at(-1);
    assert.deepEqual([last.types, last.rarities, last.keywords, last.sets, last.colors], [[], [], [], [], []]);
    assert.equal(f.button.querySelector('.filter-count').hidden, true);
    assert.equal(document.querySelectorAll('.panel-sheet').length, 0, 'Blatt geschlossen');
    f.button.remove();
  });

  test('Bestätigungsdialog: Abbrechen, OK, Pflichtwort, Escape', async () => {
    let p = ui.overlay.confirmDialog({ title: 'T', text: 'X' });
    document.querySelector('.panel-dialog .btn:not(.btn-primary)').click();
    assert.equal(await p, false);
    p = ui.overlay.confirmDialog({ title: 'T', text: 'X' });
    document.querySelector('.panel-dialog .btn-primary').click();
    assert.equal(await p, true);
    p = ui.overlay.confirmDialog({ title: 'T', text: 'X', danger: true, requireText: 'LÖSCHEN' });
    const ok = document.querySelector('.panel-dialog .btn-danger');
    assert.equal(ok.disabled, true);
    const input = document.querySelector('.panel-dialog input');
    input.value = 'löschen'; input.dispatchEvent(new Event('input'));
    assert.equal(ok.disabled, true);
    input.value = 'LÖSCHEN'; input.dispatchEvent(new Event('input'));
    assert.equal(ok.disabled, false);
    ok.click();
    assert.equal(await p, true);
    p = ui.overlay.confirmDialog({ title: 'T', text: 'X' });
    document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
    assert.equal(await p, false);
    assert.equal(document.querySelectorAll('.backdrop').length, 0);
    assert.equal(document.body.classList.contains('no-scroll'), false);
  });

  test('Overlay schließt bei Klick auf Hintergrund; closeAllOverlays', () => {
    let closed = 0;
    ui.overlay.openOverlay({ build: () => {}, onClose: () => closed++ });
    document.querySelector('.backdrop').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
    assert.equal(closed, 1);
    ui.overlay.openOverlay({ build: () => {}, onClose: () => closed++ });
    ui.overlay.openOverlay({ build: () => {}, onClose: () => closed++ });
    ui.overlay.closeAllOverlays();
    assert.equal(closed, 3);
  });

  test('Toast mit Aktion und Fortschrittsbalken', () => {
    let acted = false;
    const t = ui.overlay.toast('Hallo <b>', { action: { label: 'Los', fn: () => { acted = true; } }, duration: 0 });
    assert.equal(t.textContent.startsWith('Hallo <b>'), true);
    t.querySelector('button').click();
    assert.equal(acted, true);
    assert.equal(t.isConnected, false);
    const bar = ui.overlay.progressBar(150);
    assert.equal(bar.firstChild.style.width, '100%');
    assert.equal(bar.getAttribute('aria-valuenow'), '150');
  });

  test('Kartendetails: Varianten mit Zählern, Sets, Hinweis, Bildwechsel', async () => {
    const { repo } = await makeRepo();
    await repo.getSetPrints('bbb');
    const aaa = await repo.getSetPrints('aaa');
    const group = buildGroups(aaa, 'set').find((g) => g.name === 'Lightning Bolt');
    const sheet = ui.sheet.openCardSheet({ repo }, { group, contextSet: 'aaa' });
    await wait(30);
    const panel = sheet.el;
    const titles = [...panel.querySelectorAll('.set-section-title')].map((t) => t.textContent);
    assert.equal(titles.length, 2, 'AAA und BBB (identischer Text)');
    assert.match(titles[0], /AAA/, 'aktuelles Set zuerst');
    assert.equal(panel.querySelectorAll('.variant-card').length, 8, '4 Drucke × 2 Finishes');
    assert.deepEqual([...panel.querySelectorAll('.variant-card .finish-label')].slice(0, 2).map((x) => x.textContent), ['Normal', 'Holo'], 'Beschriftung auf den Bildern');
    assert.ok([...panel.querySelectorAll('.variant-card img')].every((i) => /cards\.scryfall\.io\/normal/.test(i.getAttribute('src'))), 'große Bilder je Variante');
    assert.match(panel.querySelector('.hint').textContent, /zählen nicht extra/);
    assert.equal(panel.querySelectorAll('.variant-card .veil').length, 8, 'alles ausgegraut');
    assert.ok(panel.querySelector('.sheet-img-wrap').classList.contains('missing'));

    // Foil-Showcase hinzufügen
    const row = [...panel.querySelectorAll('.variant-card')].find((v) => /Holo/.test(v.textContent) && /Showcase/.test(v.textContent));
    row.querySelector('[aria-label="Holo (Foil) hinzufügen"]').click();
    await wait(30);
    const p301 = aaa.find((p) => p.cn === '301');
    assert.equal(repo.collection.count(p301.id, 'foil'), 1);
    assert.equal(panel.querySelectorAll('.variant-card .veil').length, 7);
    assert.ok(panel.querySelector('.set-section-title .badge-ok'));
    // Bild auf diese Variante umschalten
    const newRow = [...panel.querySelectorAll('.variant-card.owned')][0];
    newRow.querySelector('.thumb').click();
    assert.match(panel.querySelector('.sheet-img').getAttribute('src'), /normal\/front\/502\.jpg/);
    assert.ok(panel.querySelector('.sheet-img-wrap').classList.contains('foil'));
    // Entfernen
    newRow.querySelector('[aria-label="Holo (Foil) entfernen"]').click();
    await wait(30);
    assert.equal(repo.collection.count(p301.id, 'foil'), 0);
    assert.match(panel.querySelector('.credit').textContent, /Wizards of the Coast/);
    assert.equal(panel.querySelector('a.btn-link').getAttribute('rel'), 'noopener noreferrer');
    sheet.close();
  });

  test('Kartendetails: "Alle Drucke laden" holt weitere Sets', async () => {
    const { repo } = await makeRepo();
    const aaa = await repo.getSetPrints('aaa');
    const group = buildGroups(aaa, 'set').find((g) => g.name === 'Lightning Bolt');
    const sheet = ui.sheet.openCardSheet({ repo }, { group, contextSet: 'aaa' });
    await wait(20);
    assert.equal(sheet.el.querySelectorAll('.set-section').length, 1);
    [...sheet.el.querySelectorAll('button')].find((b) => /Alle Drucke/.test(b.textContent)).click();
    await wait(40);
    assert.equal(sheet.el.querySelectorAll('.set-section').length, 2);
    sheet.close();
  });

  test('findPrints: Sammlernummer, Namensanfang, Teilstring', () => {
    const prints = setPrints('aaa');
    assert.equal(ui.pack.findPrints(prints, '301')[0].cn, '301');
    assert.deepEqual(ui.pack.findPrints(prints, 'gri').map((p) => p.name), ['Grizzly Bears']);
    assert.deepEqual(ui.pack.findPrints(prints, 'charm').map((p) => p.name), ['Boros Charm']);
    assert.equal(ui.pack.findPrints(prints, 'light', 1).length, 1);
    assert.deepEqual(ui.pack.findPrints(prints, ''), []);
  });

  test('matchRoute erkennt nur gültige Routen', () => {
    assert.equal(ui.app.matchRoute('#/sets').route.nav, 'sets');
    assert.deepEqual(ui.app.matchRoute('#/set/aaa').params, { code: 'aaa' });
    assert.equal(ui.app.matchRoute('#/set/<script>'), null);
    assert.equal(ui.app.matchRoute('#/unbekannt'), null);
    assert.equal(ui.app.NAV_ITEMS.length, 5);
    assert.deepEqual(ui.app.matchRoute('#/deck/d-abc123').params, { id: 'd-abc123' });
    assert.equal(ui.app.matchRoute('#/play/d-abc123').route.nav, 'decks');
    assert.equal(ui.app.matchRoute('#/deck/<x>'), null);
  });

  describe('Gesamte App', () => {
    let repo;
    let app;
    const root = () => document.getElementById('app');
    const go = async (hash) => { dom.window.location.hash = hash; await wait(60); };

    before(async () => {
      ({ repo } = await makeRepo());
      dom.window.location.hash = '#/sets';
      app = ui.app.createApp({ root: root(), repo, win: dom.window });
      await wait(60);
    });

    test('Sets-Ansicht: Liste, Suche, Navigation aktiv', async () => {
      const rows = root().querySelectorAll('.set-row');
      assert.equal(rows.length, 2, 'Token-Set ausgeblendet, digitales Set nie');
      assert.equal(rows[0].getAttribute('href'), '#/set/bbb');
      assert.match(root().querySelector('.summary').textContent, /2 Sets · 0 geladen/);
      assert.equal(root().querySelector('.bottom-nav a.active').dataset.key, 'sets');
      const search = root().querySelector('input[type=search]');
      search.value = 'alpha'; search.dispatchEvent(new Event('input'));
      assert.equal(root().querySelectorAll('.set-row').length, 1);
      assert.equal(root().querySelector('.set-icon').getAttribute('src'), 'https://svgs.scryfall.io/sets/aaa.svg');
      assert.equal(document.title, 'Sets · MTG Sammlung');
    });

    test('Set-Ansicht: Raster, Fortschritt, Filter, Karte öffnen und abhaken', async () => {
      await go('#/set/aaa');
      assert.equal(root().querySelectorAll('.tile').length, 6);
      assert.equal(root().querySelectorAll('.tile.missing').length, 6);
      assert.match(root().querySelector('.set-progress').textContent, /0 von 6/);
      assert.ok(root().querySelector('.binder.with-logo'), 'Binder mit Set-Logo');
      assert.match(root().querySelector('.binder').style.getPropertyValue('--binder-logo'), /svgs\.scryfall\.io\/sets\/aaa\.svg/);
      assert.ok(root().querySelector('.app-header .filter-btn'), 'Filter oben rechts');
      assert.equal(root().querySelector('main [role=radio]'), null, 'kein Filter direkt in der Ansicht');
      assert.equal(root().querySelector('.back').hidden, false);
      root().querySelector('.tile[aria-label^="Grizzly"]').click();
      await wait(30);
      const plus = document.querySelector('.panel-sheet [aria-label="Normal hinzufügen"]');
      plus.click();
      await wait(40);
      document.querySelector('.panel-sheet [aria-label="Schließen"]').click();
      assert.match(root().querySelector('.set-progress').textContent, /1 von 6/);
      assert.ok(root().querySelector('.tile[aria-label^="Grizzly"]').classList.contains('owned'));
      root().querySelector('.app-header .filter-btn').click();
      [...document.querySelectorAll('.panel-sheet [role=radio]')].find((b) => b.textContent === 'Gesammelt').click();
      [...document.querySelectorAll('.panel-sheet button')].find((b) => b.textContent === 'Fertig').click();
      assert.equal(root().querySelectorAll('.tile').length, 1);
      root().querySelector('.filter-summary .link-btn').click();
      assert.equal(root().querySelectorAll('.tile').length, 6);
    });

    test('Set-Ansicht: ungültiger Set-Code leitet um', async () => {
      await go('#/set/zz');
      assert.equal(root().querySelectorAll('.tile').length, 0);
      assert.match(root().textContent, /Keine Karten/);
    });

    test('Karten-Modus: alle Karten, deutsch, Arena-Filter', async () => {
      await repo.getSetPrints('bbb');
      await go('#/cards');
      assert.match(root().querySelector('.info-box').textContent, /7 verschiedene Karten aus 2 von 2 Sets/);
      assert.equal(root().querySelectorAll('.tile').length, 7);
      assert.equal(root().querySelector('.bottom-nav a.active').dataset.key, 'cards');
      assert.ok(root().querySelector('.tile[aria-label^="Blitzschlag"]'), 'deutscher Name');
      assert.ok(root().querySelector('.tile[aria-label^="Lightning Bolt"]'), 'BBB-Bolt mit anderem Text hat keine deutsche Version');
      const openF = () => { root().querySelector('.app-header .filter-btn').click(); return document.querySelector('.panel-sheet'); };
      const closeF = () => [...document.querySelectorAll('.panel-sheet button')].find((b) => b.textContent === 'Fertig').click();
      let sh = openF();
      sh.querySelector('[aria-label="Blau"]').click();
      assert.equal(root().querySelectorAll('.tile').length, 2);
      sh.querySelector('[aria-label="Manawert 1"]').click();
      assert.deepEqual([...root().querySelectorAll('.tile')].map((t) => t.getAttribute('aria-label')), ['Delver der Geheimnisse // Insektenartige Abscheulichkeit, fehlt']);
      closeF();
      root().querySelector('.filter-summary .link-btn').click();
      assert.equal(root().querySelectorAll('.tile').length, 7, 'zurück zu allen Karten');
      sh = openF();
      [...sh.querySelectorAll('[role=radio]')].find((b) => b.textContent === 'Gesammelt').click();
      assert.equal(root().querySelectorAll('.tile').length, 1);
      [...sh.querySelectorAll('[role=radio]')].find((b) => b.textContent === 'Alle').click();
      const search = sh.querySelector('input[aria-label="Suche"]');
      search.value = 'neutralisiere'; search.dispatchEvent(new Event('input'));
      await wait(260);
      assert.equal(root().querySelectorAll('.tile').length, 1, 'Suche im deutschen Text');
      search.value = ''; search.dispatchEvent(new Event('input'));
      await wait(260);
      closeF();
    });

    test('alte Adresse #/all führt in den Karten-Modus', async () => {
      await go('#/all');
      assert.equal(dom.window.location.hash, '#/cards');
    });

    test('Booster-Ansicht: Karten erfassen, rückgängig, Booster speichern, Tagesziel', async () => {
      await repo.updateSettings({ dailyPackGoal: 1 });
      await go('#/pack');
      await wait(40);
      const select = root().querySelector('select');
      assert.equal(select.value, 'bbb', 'neuestes Set vorausgewählt');
      select.value = 'aaa'; select.dispatchEvent(new Event('change'));
      await wait(40);
      const input = root().querySelector('input[type=search]');
      input.value = '3'; input.dispatchEvent(new Event('input'));
      const result = root().querySelector('.result');
      assert.match(result.textContent, /Gegenzauber/);
      result.click();
      await wait(30);
      assert.equal(root().querySelectorAll('.pack-list li').length, 1);
      const counterspell = (await repo.getSetPrints('aaa')).find((p) => p.cn === '3');
      assert.equal(repo.collection.count(counterspell.id, 'nonfoil'), 1);
      // Foil umschalten + zweite Karte
      [...root().querySelectorAll('.chip')].find((c) => c.textContent === 'Foil').click();
      input.value = 'forest'; input.dispatchEvent(new Event('input'));
      root().querySelector('.result').click();
      await wait(30);
      assert.equal(root().querySelectorAll('.pack-list li').length, 2);
      // Rückgängig
      root().querySelectorAll('.pack-list li button')[1].click();
      await wait(30);
      assert.equal(root().querySelectorAll('.pack-list li').length, 1);
      [...root().querySelectorAll('button')].find((b) => b.textContent === 'Booster fertig').click();
      await wait(40);
      assert.equal((await repo.packsOn()).length, 1);
      assert.match(root().querySelector('.info-box').textContent, /Heute geöffnet: 1 Booster/);
      assert.match(root().querySelector('.info-box').textContent, /langsam/);
    });

    test('Einstellungen: Bildmodus, Fehlende-Karten-Stil, Set-Typen, Tagesziel', async () => {
      await go('#/settings');
      const radio = root().querySelector('input[name=imageMode][value=standard]');
      radio.checked = true; radio.dispatchEvent(new Event('change'));
      await wait(10);
      assert.equal(repo.settings.imageMode, 'standard');
      const ph = root().querySelector('input[name=missingStyle][value=placeholder]');
      ph.checked = true; ph.dispatchEvent(new Event('change'));
      await wait(10);
      assert.equal(repo.settings.missingStyle, 'placeholder');
      const tokenBox = [...root().querySelectorAll('.check')].find((l) => l.textContent === 'Token').querySelector('input');
      tokenBox.checked = true; tokenBox.dispatchEvent(new Event('change'));
      await wait(10);
      assert.ok(!repo.settings.hiddenSetTypes.includes('token'));
      const goal = root().querySelector('input[type=number]');
      goal.value = '500'; goal.dispatchEvent(new Event('change'));
      await wait(10);
      assert.equal(repo.settings.dailyPackGoal, 36);
      assert.equal(goal.value, '36');
      assert.match(root().textContent, /nicht von Wizards of the Coast/);
    });

    test('Einstellungen: Alles löschen braucht Pflichtwort', async () => {
      [...root().querySelectorAll('button')].find((b) => b.textContent === 'Alles löschen').click();
      await wait(10);
      const input = document.querySelector('.panel-dialog input');
      input.value = 'LÖSCHEN'; input.dispatchEvent(new Event('input'));
      document.querySelector('.panel-dialog .btn-danger').click();
      await wait(80);
      assert.equal(repo.collection.size, 0);
      assert.equal(dom.window.location.hash, '#/sets');
    });

    test('keine Ansicht zeigt "null" oder "undefined" als Text', async () => {
      for (const hash of ['#/sets', '#/set/aaa', '#/cards', '#/decks', '#/pack', '#/settings', '#/sets']) {
        await go(hash);
        await wait(40);
        assert.doesNotMatch(root().textContent, /null|undefined|NaN/, hash);
      }
    });

    test('unbekannte Route führt zu Sets', async () => {
      await go('#/hack');
      assert.equal(dom.window.location.hash, '#/sets');
      assert.ok(app.ctx.repo === repo);
    });
  });
});

// ============================================================================================
// 12b. Deutsch, Arena-Filter, Karten-Modus (Version 1.1)
// ============================================================================================
describe('Deutsche Kartendaten', () => {
  test('slimLocalized übernimmt gedruckte deutsche Felder, auch bei doppelseitigen Karten', () => {
    const bolt = slimLocalized(RAW_DE[0]);
    assert.equal(bolt.name, 'Blitzschlag');
    assert.equal(bolt.typeLine, 'Spontanzauber');
    assert.equal(bolt.img.s, 'https://cards.scryfall.io/small/front/501.jpg');
    const delver = slimLocalized(RAW_DE[4]);
    assert.equal(delver.name, 'Delver der Geheimnisse // Insektenartige Abscheulichkeit');
    assert.match(delver.text, /\n\/\/\nFliegend$/);
    assert.equal(delver.imgBack.s, 'https://cards.scryfall.io/small/front/570.jpg');
  });

  test('slimLocalized verwirft fehlende/Platzhalter-Bilder, fremde Hosts und Unbrauchbares', () => {
    assert.equal(slimLocalized(RAW_DE[2]).img, null, 'image_status missing');
    assert.equal(slimLocalized({ ...RAW_DE[0], image_status: 'placeholder' }).img, null);
    assert.equal(slimLocalized({ ...RAW_DE[0], image_uris: { small: 'https://evil.example/x.jpg' } }).img, null);
    assert.equal(slimLocalized({ ...RAW_DE[0], id: 'x' }), null);
    assert.equal(slimLocalized({ ...RAW_DE[0], set: 'A B' }), null);
    assert.equal(slimLocalized({ object: 'card', id: uuid(1), set: 'aaa', collector_number: '1', image_status: 'missing' }), null);
    assert.equal(slimLocalized(null), null);
  });

  test('attachLocalized verbindet über Set + Sammlernummer', () => {
    const prints = RAW_CARDS.filter((c) => c.set === 'aaa').map(slimCard);
    const hits = attachLocalized(prints, RAW_DE.map(slimLocalized));
    assert.equal(hits, 5);
    assert.equal(prints.find((p) => p.cn === '3').de.name, 'Gegenzauber');
    assert.equal(prints.find((p) => p.cn === '4').de, undefined, 'Boros Charm ohne deutsche Version');
  });

  test('localized fällt auf Englisch zurück; Englisch-Modus ignoriert Deutsch', () => {
    const [bolt, charm] = [setPrints('aaa').find((p) => p.cn === '1'), setPrints('aaa').find((p) => p.cn === '4')];
    assert.deepEqual([localized(bolt).name, localized(bolt).isGerman], ['Blitzschlag', true]);
    assert.equal(localized(bolt, 'en').name, 'Lightning Bolt');
    assert.equal(localized(bolt, 'en').text, BOLT);
    assert.deepEqual([localized(charm).name, localized(charm).isGerman], ['Boros Charm', false]);
    assert.equal(displayName(bolt, 'de'), 'Blitzschlag');
    assert.equal(smallImage(bolt, 'de'), 'https://cards.scryfall.io/small/front/501.jpg');
    const bears = setPrints('aaa').find((p) => p.cn === '2');
    assert.equal(smallImage(bears, 'de'), 'https://cards.scryfall.io/small/front/3.jpg', 'deutsches Bild fehlt');
    assert.equal(localized(bears).typeLine, 'Legendäre Kreatur — Bär');
  });

  test('keywordLabel übersetzt bekannte Schlüsselwörter', () => {
    assert.equal(keywordLabel('Flying'), 'Fliegend');
    assert.equal(keywordLabel('Flying', 'en'), 'Flying');
    assert.equal(keywordLabel('Unbekannt'), 'Unbekannt');
    assert.deepEqual(slim(7).keywords, ['Transform', 'Flying']);
  });

  test('Scryfall-Client hängt deutsche Daten an – und verkraftet einen Ausfall der deutschen Abfrage', async () => {
    const ok = fakeApi({ pageSize: 50 });
    const prints = await ok.api.fetchSetCards('aaa');
    assert.equal(prints.find((p) => p.cn === '1').de.name, 'Blitzschlag');
    assert.ok(ok.calls.some((c) => decodeURIComponent(c.url).includes('lang:de')));
    const broken = fakeApi({ pageSize: 50, failGerman: true });
    const fallback = await broken.api.fetchSetCards('aaa');
    assert.equal(fallback.length, 7);
    assert.ok(fallback.every((p) => !p.de), 'nur Englisch');
    const byOracle = await ok.api.fetchPrintsByOracle(uuid(1001));
    assert.equal(byOracle.find((p) => p.set === 'aaa' && p.cn === '1').de.name, 'Blitzschlag');
  });

  test('veralteter Cache (Datenversion 1) wird automatisch neu geladen, Sammlung bleibt', async () => {
    const { repo, calls } = await makeRepo();
    await repo.getSetPrints('aaa');
    await repo.setCount((await repo.getSetPrints('aaa'))[0], 'nonfoil', 1);
    const st = await repo.storage.get('setStatus', 'aaa');
    await repo.storage.put('setStatus', { ...st, v: 1 });
    repo.setStatus.set('aaa', { ...st, v: 1 });
    repo.printCache.clear();
    assert.equal(repo.isSetLoaded('aaa'), false);
    assert.ok(repo.completionOf('aaa'), 'Fortschritt bleibt sichtbar');
    const before = calls.length;
    await repo.getSetPrints('aaa');
    assert.ok(calls.length > before, 'neu geladen');
    assert.equal(repo.isSetLoaded('aaa'), true);
    assert.equal(repo.collection.size, 1);
    assert.ok(repo.collection.toArray()[0].imgDe, 'deutsches Bild im Sammlungseintrag ergänzt');
  });

  test('Backup übernimmt Sprache, Startmodus und deutsches Bild', async () => {
    const doc = await buildExport({ entries: [{ ...entryFromPrint(setPrints('aaa')[0]), counts: { nonfoil: 1, foil: 0, etched: 0 } }], packs: [], settings: { cardLanguage: 'en', startMode: 'cards' } });
    const res = await parseImport(JSON.stringify(doc));
    assert.equal(res.data.settings.cardLanguage, 'en');
    assert.equal(res.data.settings.startMode, 'cards');
    assert.equal(res.data.entries[0].imgDe, 'https://cards.scryfall.io/small/front/501.jpg');
    const bad = await parseImport(JSON.stringify({ app: 'mtg-sammlung', schema: 1, data: { entries: [], settings: { cardLanguage: 'xx', startMode: 'hack' } } }));
    assert.equal(bad.data.settings.cardLanguage, 'de');
    assert.equal(bad.data.settings.startMode, 'sets');
  });
});

describe('Arena-Filter', () => {
  const g = (colors, extra = {}) => ({ colors, typeLine: 'Instant', ...extra });

  test('Farbmodus "enthält": irgendeine gewählte Farbe, farblos, mehrfarbig', () => {
    assert.equal(matchesColors(g(['U']), ['U']), true);
    assert.equal(matchesColors(g(['U', 'R']), ['R']), true);
    assert.equal(matchesColors(g(['G']), ['U']), false);
    assert.equal(matchesColors(g([]), ['C']), true);
    assert.equal(matchesColors(g(['W']), ['C']), false);
    assert.equal(matchesColors(g(['W', 'U']), ['M']), true);
    assert.equal(matchesColors(g(['W']), ['M']), false);
    assert.equal(matchesColors(g(['W']), []), true);
  });

  test('Farbmodus "genau": exakt diese Farben', () => {
    assert.equal(matchesColors(g(['U', 'R']), ['U', 'R'], 'exact'), true);
    assert.equal(matchesColors(g(['U']), ['U', 'R'], 'exact'), false);
    assert.equal(matchesColors(g(['U', 'R', 'G']), ['U', 'R'], 'exact'), false);
    assert.equal(matchesColors(g([]), ['C'], 'exact'), true);
    assert.equal(matchesColors(g(['W', 'B']), ['M'], 'exact'), true);
    assert.equal(matchesColors(g(['W']), ['W', 'M'], 'exact'), false);
  });

  test('Farbmodus "höchstens": Teilmenge (farblos immer dabei)', () => {
    assert.equal(matchesColors(g(['U']), ['U', 'R'], 'atMost'), true);
    assert.equal(matchesColors(g(['U', 'R']), ['U', 'R'], 'atMost'), true);
    assert.equal(matchesColors(g(['U', 'G']), ['U', 'R'], 'atMost'), false);
    assert.equal(matchesColors(g([]), ['U'], 'atMost'), true);
    assert.equal(matchesColors(g(['U']), ['U', 'R', 'M'], 'atMost'), false);
  });

  test('Manawert-Stufen, Kartentypen inkl. Legendär, Schlüsselwörter, Sets', () => {
    assert.deepEqual([0, 1, 6.5, 7, 12, -1, undefined].map(cmcBucket), [0, 1, 6, 7, 7, 0, 0]);
    assert.deepEqual(typeCategories({ typeLine: 'Legendary Artifact Creature — Golem' }), ['creature', 'artifact', 'legendary']);
    assert.deepEqual(typeCategories({ typeLine: 'Legendary Conspiracy' }), ['legendary', 'other']);
    assert.equal(typeCategory({ typeLine: 'Legendary Creature' }), 'creature');
    assert.deepEqual(typeCategories({ typeLine: 'Basic Land — Forest' }), ['land', 'basic']);
    const groups = buildGroups([...setPrints('aaa'), ...setPrints('bbb')], 'global');
    const col = new Collection();
    const run = (c) => applyCriteria(groups, { lang: 'en', sort: 'name', ...c }, col).map((x) => x.name);
    assert.deepEqual(run({ cmc: [2] }), ['Boros Charm', 'Counterspell', 'Grizzly Bears']);
    assert.deepEqual(run({ cmc: [0, 7] }), ['Forest']);
    assert.deepEqual(run({ types: ['legendary'] }), ['Grizzly Bears']);
    assert.deepEqual(run({ types: ['basic'] }), ['Forest']);
    assert.deepEqual(run({ keywords: ['Flying'] }), ['Delver of Secrets // Insectile Aberration']);
    assert.deepEqual(run({ keywords: ['Flying', 'Vigilance'] }), [], 'alle gewählten müssen zutreffen');
    assert.deepEqual(run({ sets: ['bbb'] }), ['Counterspell', 'Lightning Bolt', 'Lightning Bolt']);
    assert.deepEqual(run({ colors: ['R', 'W'], colorMode: 'exact' }), ['Boros Charm']);
  });

  test('Suche und Namenssortierung auf Deutsch', () => {
    const groups = buildGroups(setPrints('aaa'), 'set');
    const col = new Collection();
    const de = applyCriteria(groups, { sort: 'name', lang: 'de' }, col).map((x) => displayName(x.standard, 'de'));
    assert.deepEqual(de, [...de].sort((a, b) => a.localeCompare(b, 'de')));
    assert.ok(de.includes('Gegenzauber'));
    assert.deepEqual(applyCriteria(groups, { text: 'schadenspunkte' }, col).map((x) => x.name), ['Lightning Bolt']);
    assert.deepEqual(applyCriteria(groups, { text: 'damage to any' }, col).map((x) => x.name), ['Lightning Bolt'], 'Englisch findet auch');
  });

  test('activeFilterCount und keywordStats', () => {
    assert.equal(activeFilterCount({}), 0);
    assert.equal(activeFilterCount({ status: 'owned', colors: ['U'], cmc: [1, 2], keywords: ['Flying'] }), 4);
    const stats = keywordStats([{ keywords: ['Flying', 'Haste'] }, { keywords: ['Flying'] }, {}]);
    assert.deepEqual(stats, [{ keyword: 'Flying', count: 2 }, { keyword: 'Haste', count: 1 }]);
  });
});

describe('Oberfläche 1.1', () => {
  let dom;
  let ui;
  const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

  before(async () => {
    dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { url: 'https://localhost/', virtualConsole: new VirtualConsole(), pretendToBeVisual: true });
    for (const k of ['window', 'document', 'Node', 'HTMLElement', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle']) {
      globalThis[k] = k === 'window' ? dom.window : dom.window[k];
    }
    dom.window.scrollTo = () => {};
    ui = {
      symbols: await import('../src/ui/components/symbols.js'),
      sheet: await import('../src/ui/components/cardSheet.js'),
      app: await import('../src/ui/app.js'),
      pack: await import('../src/ui/views/packView.js'),
    };
  });

  test('Mana-Symbole: URLs, Hybrid, unbekannte Symbole als Text', () => {
    assert.equal(ui.symbols.symbolUrl('W'), 'https://svgs.scryfall.io/card-symbols/W.svg');
    assert.equal(ui.symbols.symbolUrl('2/U'), 'https://svgs.scryfall.io/card-symbols/2U.svg');
    assert.equal(ui.symbols.symbolUrl('../x'), null);
    const cost = ui.symbols.manaCost('{2}{U}{U} // {R}');
    assert.deepEqual([...cost.querySelectorAll('img')].map((i) => i.getAttribute('alt')), ['{2}', '{U}', '{U}', '{R}']);
    assert.match(cost.textContent, /\/\//);
    assert.equal(ui.symbols.manaSymbol('<x>').tagName, 'SPAN');
    assert.equal(ui.symbols.manaCost('').childNodes.length, 0);
  });

  test('Kartenblatt zeigt Deutsch, Mana-Symbole, Schlüsselwörter und englischen Originaltext', async () => {
    const { repo } = await makeRepo();
    const aaa = await repo.getSetPrints('aaa');
    const delver = buildGroups(aaa, 'set').find((x) => x.name.startsWith('Delver'));
    const sheet = ui.sheet.openCardSheet({ repo }, { group: delver, contextSet: 'aaa' });
    await wait();
    const el = sheet.el;
    assert.equal(el.querySelector('.sheet-title').textContent, 'Delver der Geheimnisse // Insektenartige Abscheulichkeit');
    assert.match(el.querySelector('.oracle').textContent, /Versorgungssegments/);
    assert.deepEqual([...el.querySelectorAll('.keywords .chip')].map((c) => c.textContent), ['Transformieren', 'Fliegend']);
    assert.match(el.querySelector('details.english').textContent, /Delver of Secrets/);
    assert.equal(el.querySelector('.type-line img').getAttribute('src'), 'https://svgs.scryfall.io/card-symbols/U.svg');
    assert.match(el.querySelector('.sheet-img').getAttribute('src'), /normal\/front\/507\.jpg/);
    sheet.close();
    const charm = buildGroups(aaa, 'set').find((x) => x.name === 'Boros Charm');
    const s2 = ui.sheet.openCardSheet({ repo }, { group: charm, contextSet: 'aaa' });
    await wait();
    assert.match(s2.el.textContent, /Keine deutsche Version vorhanden/);
    assert.match(s2.el.querySelector('.variant-card .tags').textContent, /nur Englisch/);
    s2.close();
  });

  test('Booster-Suche findet deutsche und englische Namen', () => {
    const prints = setPrints('aaa');
    assert.deepEqual(ui.pack.findPrints(prints, 'gegen').map((p) => p.cn), ['3']);
    assert.deepEqual(ui.pack.findPrints(prints, 'counter').map((p) => p.cn), ['3']);
    assert.deepEqual(ui.pack.findPrints(prints, 'blitz').map((p) => p.cn), ['1', '301']);
  });

  test('Startmodus und Sprachwechsel in der App', async () => {
    const { repo } = await makeRepo();
    await repo.refreshSets();
    await repo.getSetPrints('aaa');
    await repo.updateSettings({ startMode: 'cards' });
    const root = document.getElementById('app');
    dom.window.history.replaceState(null, '', '/');
    const app = ui.app.createApp({ root, repo, win: dom.window });
    await wait(60);
    assert.equal(dom.window.location.hash, '#/cards', 'startet im Karten-Modus');
    assert.equal(root.querySelector('.bottom-nav a.active').dataset.key, 'cards');
    assert.ok(root.querySelector('.tile[aria-label^="Gegenzauber"]'));
    await repo.updateSettings({ cardLanguage: 'en' });
    await wait(60);
    assert.ok(root.querySelector('.tile[aria-label^="Counterspell"]'), 'Sprache sofort umgestellt');
    dom.window.location.hash = '#/settings';
    await wait(60);
    assert.equal(root.querySelector('input[name=cardLanguage]'), null, 'keine Sprachwahl mehr – immer Deutsch');
    await repo.updateSettings({ cardLanguage: 'de' });
    const sets = root.querySelector('input[name=startMode][value=sets]');
    sets.checked = true; sets.dispatchEvent(new Event('change'));
    await wait(20);
    assert.equal(repo.settings.cardLanguage, 'de');
    assert.equal(repo.settings.startMode, 'sets');
    assert.deepEqual(ui.app.NAV_ITEMS.map((n) => n.label), ['Sets', 'Karten', 'Decks', 'Booster', 'Mehr']);
    assert.ok(app);
  });
});

// ============================================================================================
// 2.0: Formate, Decks, Testspiel, Wochen-Update, Statistik, Binder, Installation
// ============================================================================================
const card = (o) => ({ identity: o.identity || 'id-' + String(o.n || 1).padStart(14, '0'), oracleId: o.oracleId || uuid(5000 + (o.n || 1)), name: o.name || 'Karte ' + o.n,
  typeLine: o.typeLine || 'Creature — Test', oracleText: o.text || '', manaCost: o.cost || '{1}', cmc: o.cmc ?? 1, colorIdentity: o.ci || [],
  rarity: o.rarity || 'common', legalities: o.legal || { standard: 'legal', modern: 'legal', commander: 'legal', vintage: 'legal', legacy: 'legal' } });

describe('Formate und Bannlisten', () => {
  test('effectiveLegality: gespeicherte Werte, Bannliste hat Vorrang (Bann und Entbannung), freies Spiel', () => {
    const c = card({ n: 1, legal: { modern: 'legal', legacy: 'banned', standard: 'not_legal' } });
    assert.equal(formats.effectiveLegality(c, 'modern'), 'legal');
    assert.equal(formats.effectiveLegality(c, 'standard'), 'not_legal');
    assert.equal(formats.effectiveLegality(c, 'pauper'), 'not_legal', 'unbekannt = nicht erlaubt');
    const bl = { formats: { modern: { banned: [c.oracleId], restricted: [] }, legacy: { banned: [], restricted: [] }, vintage: { banned: [], restricted: [c.oracleId] } } };
    assert.equal(formats.effectiveLegality(c, 'modern', bl), 'banned', 'neuer Bann');
    assert.equal(formats.effectiveLegality(c, 'legacy', bl), 'legal', 'Entbannung');
    assert.equal(formats.effectiveLegality({ ...c, legalities: { vintage: 'legal' } }, 'vintage', bl), 'restricted');
    assert.equal(formats.effectiveLegality(c, 'casual', bl), 'legal');
  });

  test('copyLimit: Standardländer, "beliebig viele", "bis zu sieben", eingeschränkt, Singleton', () => {
    assert.equal(formats.copyLimit({ typeLine: 'Basic Land — Forest' }, 'standard', 'legal'), null);
    assert.equal(formats.copyLimit({ typeLine: 'Creature', oracleText: 'A deck can have any number of cards named Relentless Rats.' }, 'modern', 'legal'), null);
    assert.equal(formats.copyLimit({ typeLine: 'Creature', oracleText: 'A deck can have up to seven cards named Seven Dwarves.' }, 'modern', 'legal'), 7);
    assert.equal(formats.copyLimit({ typeLine: 'Instant' }, 'vintage', 'restricted'), 1);
    assert.equal(formats.copyLimit({ typeLine: 'Instant' }, 'commander', 'legal'), 1);
    assert.equal(formats.copyLimit({ typeLine: 'Instant' }, 'standard', 'legal'), 4);
    assert.equal(formats.copyLimit({ typeLine: 'Instant' }, 'casual', 'legal'), null);
  });

  test('canBeCommander', () => {
    assert.equal(formats.canBeCommander({ typeLine: 'Legendary Creature — Elf' }), true);
    assert.equal(formats.canBeCommander({ typeLine: 'Creature — Elf' }), false);
    assert.equal(formats.canBeCommander({ typeLine: 'Legendary Planeswalker — Teferi', oracleText: 'Teferi can be your commander.' }), true);
    assert.equal(formats.canBeCommander({ typeLine: 'Legendary Planeswalker' }, 'oathbreaker'), true);
    assert.equal(formats.canBeCommander({ typeLine: 'Creature', rarity: 'uncommon' }, 'paupercommander'), true);
  });

  test('validateDeck: Standard – Größe, Kopien, Bann, nicht erlaubt, Sideboard, Besitz', () => {
    const bolt = card({ n: 1, name: 'Bolt' });
    const banned = card({ n: 2, name: 'Bad', legal: { standard: 'banned' } });
    const old = card({ n: 3, name: 'Old', legal: { standard: 'not_legal' } });
    const forest = card({ n: 4, name: 'Forest', typeLine: 'Basic Land — Forest' });
    const lookup = new Map([bolt, banned, old, forest].map((c) => [c.identity, c]));
    const deck = { format: 'standard', cards: [
      { identity: bolt.identity, qty: 5, zone: 'main' }, { identity: banned.identity, qty: 1, zone: 'main' },
      { identity: old.identity, qty: 1, zone: 'main' }, { identity: forest.identity, qty: 30, zone: 'main' },
      { identity: bolt.identity, qty: 16, zone: 'side' },
    ] };
    const v = formats.validateDeck(deck, lookup, { ownedCount: () => 2 });
    assert.equal(v.ok, false);
    const text = v.errors.join('\n');
    assert.match(text, /Zu wenige Karten: 37 von mindestens 60/);
    assert.match(text, /Bolt: 21 Exemplare, erlaubt sind 4/);
    assert.match(text, /Bad ist in Standard gebannt/);
    assert.match(text, /Old ist in Standard nicht erlaubt/);
    assert.match(text, /Sideboard zu groß: 16 von höchstens 15/);
    assert.match(v.warnings.join('\n'), /Bolt: 21 im Deck, aber nur 2 in der Sammlung/);
    assert.doesNotMatch(v.warnings.join('\n'), /Forest/, 'Standardländer sind vom Besitz ausgenommen');
    assert.deepEqual(v.cardStatus.get(banned.identity).problems, ['Gebannt', 'nur 2 im Besitz'].slice(0, 1).concat(v.cardStatus.get(banned.identity).problems.slice(1)));
    assert.equal(v.cardStatus.get(old.identity).legality, 'not_legal');
    const ok = formats.validateDeck({ format: 'standard', cards: [{ identity: bolt.identity, qty: 4, zone: 'main' }, { identity: forest.identity, qty: 56, zone: 'main' }] }, lookup, {});
    assert.equal(ok.ok, true);
    assert.equal(ok.total, 60);
  });

  test('validateDeck: Commander – genau 100, Commander nötig, Farbidentität, Singleton', () => {
    const cmd = card({ n: 10, name: 'Boss', typeLine: 'Legendary Creature — Elf', ci: ['G'] });
    const green = card({ n: 11, name: 'Green', ci: ['G'] });
    const blue = card({ n: 12, name: 'Blue', ci: ['U'] });
    const forest = card({ n: 13, name: 'Forest', typeLine: 'Basic Land — Forest' });
    const lookup = new Map([cmd, green, blue, forest].map((c) => [c.identity, c]));
    const noCmd = formats.validateDeck({ format: 'commander', cards: [{ identity: green.identity, qty: 1, zone: 'main' }] }, lookup);
    assert.match(noCmd.errors.join(), /braucht einen Commander/);
    const deck = { format: 'commander', cards: [
      { identity: cmd.identity, qty: 1, zone: 'commander' }, { identity: green.identity, qty: 2, zone: 'main' },
      { identity: blue.identity, qty: 1, zone: 'main' }, { identity: forest.identity, qty: 96, zone: 'main' }] };
    const v = formats.validateDeck(deck, lookup);
    assert.equal(v.total, 100);
    assert.match(v.errors.join('\n'), /Green: 2 Exemplare, erlaubt sind 1/);
    assert.match(v.errors.join('\n'), /Blue passt nicht zur Farbidentität/);
    const wrongCmd = formats.validateDeck({ format: 'commander', cards: [{ identity: green.identity, qty: 1, zone: 'commander' }] }, lookup);
    assert.match(wrongCmd.errors.join(), /kann nicht Commander sein/);
    const cmdInStandard = formats.validateDeck({ format: 'standard', cards: [{ identity: cmd.identity, qty: 1, zone: 'commander' }] }, lookup);
    assert.match(cmdInStandard.errors.join(), /hat keinen Commander/);
  });

  test('Export im klassischen Format und Import (inkl. Arena-Zeilen, SB:, Commander)', () => {
    const lookup = new Map([
      ['id-00000000000001', { name: 'Lightning Bolt' }], ['id-00000000000002', { name: 'Delver of Secrets // Insectile Aberration' }],
      ['id-00000000000003', { name: 'Duress' }], ['id-00000000000004', { name: 'Atraxa' }]]);
    const deck = { cards: [
      { identity: 'id-00000000000001', name: 'Lightning Bolt', qty: 4, zone: 'main' },
      { identity: 'id-00000000000002', name: 'Delver of Secrets // Insectile Aberration', qty: 3, zone: 'main' },
      { identity: 'id-00000000000003', name: 'Duress', qty: 2, zone: 'side' }] };
    const text = formats.exportDeckText(deck, lookup);
    assert.equal(text, '3 Delver of Secrets\n4 Lightning Bolt\n\nSideboard\n2 Duress\n');
    const cmdText = formats.exportDeckText({ cards: [{ identity: 'id-00000000000004', name: 'Atraxa', qty: 1, zone: 'commander' }, deck.cards[0]] }, lookup);
    assert.equal(cmdText, 'Commander\n1 Atraxa\n\nDeck\n4 Lightning Bolt\n');
    const find = (n) => [...lookup.entries()].map(([identity, c]) => ({ identity, name: c.name })).find((c) => c.name.split(' // ')[0].toLowerCase() === n.toLowerCase()) || null;
    const parsed = formats.parseDeckText(text, find);
    assert.deepEqual(parsed.cards.map((c) => [c.qty, c.zone]), [[3, 'main'], [4, 'main'], [2, 'side']]);
    const arena = formats.parseDeckText('Deck\n4 Lightning Bolt (M10) 146\n2x Lightning Bolt\nSB: 1 Duress\n1 Unbekannt\nquatsch\n\nCommander\n1 Atraxa', find);
    assert.deepEqual(arena.cards.map((c) => [c.name, c.qty, c.zone]), [['Lightning Bolt', 6, 'main'], ['Duress', 1, 'side'], ['Atraxa', 1, 'commander']]);
    assert.deepEqual(arena.unknown, ['Unbekannt', 'quatsch']);
    const blankSide = formats.parseDeckText('4 Lightning Bolt\n\n2 Duress', find);
    assert.deepEqual(blankSide.cards.map((c) => c.zone), ['main', 'side'], 'Leerzeile trennt Sideboard (MTGO)');
    assert.equal(formats.exportName({ name: 'Fire // Ice' }), 'Fire');
  });

  test('availableFormats: bekannte + neue aus Daten, ohne digitale', () => {
    const keys = formats.availableFormats(['standard', 'newformat', 'alchemy', 'historic', 'BAD!']).map((f) => f.key);
    assert.ok(keys.includes('newformat'), 'neues Format erscheint automatisch');
    assert.ok(!keys.includes('alchemy') && !keys.includes('historic'));
    assert.ok(!keys.includes('BAD!'));
    assert.deepEqual(formats.rulesFor('newformat').min, 60);
  });
});

describe('Decks (Datenmodell)', () => {
  test('newDeck, cleanName, changeCard, qtyIn, deckSize', () => {
    const d = decks.newDeck({ name: '  Mein\u0000  Deck ', format: 'modern', now: 5, id: 'd-test123' });
    assert.deepEqual([d.name, d.format, d.id, d.cards.length], ['Mein Deck', 'modern', 'd-test123', 0]);
    assert.equal(decks.cleanName(''), 'Neues Deck');
    assert.equal(decks.cleanName('x'.repeat(200)).length, 60);
    const c = { identity: 'id-00000000000001', name: 'Bolt', standard: { oracleId: uuid(1) } };
    let d2 = decks.changeCard(d, c, 'main', 3, 10);
    d2 = decks.changeCard(d2, c, 'side', 2, 11);
    assert.equal(decks.qtyIn(d2, c.identity), 5);
    assert.equal(decks.qtyIn(d2, c.identity, 'side'), 2);
    assert.equal(decks.deckSize(d2), 3);
    assert.equal(d2.cards[0].oracleId, uuid(1));
    d2 = decks.changeCard(d2, c, 'side', -5);
    assert.equal(decks.qtyIn(d2, c.identity, 'side'), 0);
    assert.equal(d.cards.length, 0, 'unveränderlich');
    assert.equal(decks.changeCard(d, c, 'main', -1), d);
    assert.throws(() => decks.changeCard(d, c, 'hand', 1), RangeError);
    assert.match(decks.newDeckId(), /^d-[0-9a-f-]{36}$/);
  });

  test('setCommander verschiebt bisherigen Commander ins Hauptdeck', () => {
    const a = { identity: 'id-00000000000001', name: 'A' };
    const b = { identity: 'id-00000000000002', name: 'B' };
    let d = decks.newDeck({ name: 'C', format: 'commander', id: 'd-cmdtest1' });
    d = decks.changeCard(d, b, 'main', 1);
    d = decks.setCommander(d, a);
    d = decks.setCommander(d, b);
    assert.deepEqual(d.cards.map((c) => [c.name, c.zone, c.qty]).sort(), [['A', 'main', 1], ['B', 'commander', 1]]);
    assert.equal(decks.deckSize(d), 2);
  });

  test('sanitizeDeck verwirft Unsinn und begrenzt Werte', () => {
    assert.equal(decks.sanitizeDeck({ id: 'x' }), null);
    assert.equal(decks.sanitizeDeck(null), null);
    const d = decks.sanitizeDeck({ id: 'd-abcdef1', name: '<b>x</b>', format: 'EVIL', cards: [
      { identity: 'id-00000000000001', qty: 999, zone: 'main' }, { identity: 'id-00000000000001', qty: 2, zone: 'main' },
      { identity: 'kaputt', qty: 1 }, { identity: 'id-00000000000002', qty: 0 }, { identity: 'id-00000000000003', qty: 1, zone: 'hand', oracleId: 'x' }, null,
    ] });
    assert.equal(d.format, 'standard');
    assert.equal(d.name, '<b>x</b>', 'nur Text – wird nie als HTML angezeigt');
    assert.deepEqual(d.cards.map((c) => [c.identity, c.qty, c.zone, c.oracleId]), [['id-00000000000001', 250, 'main', null], ['id-00000000000003', 1, 'main', null]]);
  });
});

describe('Testspiel-Engine', () => {
  const mk = (o) => game.toGameCard({ name: o.name, typeLine: o.type || 'Creature — Test', manaCost: o.cost ?? '{1}', cmc: o.cmc || 1,
    power: String(o.p ?? 2), toughness: String(o.t ?? 2), keywords: o.kw || [], producedMana: o.prod || [] });
  const mountain = () => mk({ name: 'Mountain', type: 'Basic Land — Mountain', cost: '', prod: ['R'] });
  const deckOf = (spells, lands = 24, landFn = mountain) => [...Array.from({ length: lands }, landFn), ...spells];
  const put = (state, who, c, { sick = false } = {}) => { const inst = { ...c, uid: who[0] + 'x' + (++state.nextUid), owner: who, tapped: false, sick, damage: 0 }; state[who].battlefield.push(inst); return inst; };

  test('parseCost und payPlan (Farben, Hybrid, Generisch, zu wenig)', () => {
    assert.deepEqual(game.parseCost('{2}{U}{U}'), { generic: 2, pips: [['U'], ['U']] });
    assert.deepEqual(game.parseCost('{X}{W/U}{2/B}{G/P}{S}'), { generic: 1, pips: [['W', 'U'], ['B'], ['G']] });
    const src = (uid, produces) => ({ uid, produces });
    assert.deepEqual(game.payPlan([src('a', ['R']), src('b', ['U']), src('c', ['U'])], '{1}{U}'), ['b', 'a']);
    assert.equal(game.payPlan([src('a', ['R']), src('b', ['R'])], '{U}'), null);
    assert.deepEqual(game.payPlan([src('a', ['U', 'R']), src('b', ['U'])], '{U}{R}'), ['b', 'a'], 'Backtracking');
    assert.deepEqual(game.payPlan([src('a', ['W'])], '{W/U}'), ['a']);
    assert.equal(game.payPlan([src('a', ['W'])], '{2}'), null);
  });

  test('Zufall ist deterministisch (gleicher Seed = gleiche Reihenfolge)', () => {
    const list = Array.from({ length: 20 }, (_, i) => i);
    assert.deepEqual(game.shuffle(list, 7), game.shuffle(list, 7));
    assert.notDeepEqual(game.shuffle(list, 7), game.shuffle(list, 8));
    assert.deepEqual(list, Array.from({ length: 20 }, (_, i) => i), 'Original unverändert');
  });

  test('Gegner: je Farbe ein Deck, nur Länder und Kreaturen, immer gleiche Reihenfolge', () => {
    assert.deepEqual(Object.keys(OPPONENTS), ['W', 'U', 'B', 'R', 'G']);
    for (const color of Object.keys(OPPONENTS)) {
      const lib = opponentLibrary(color);
      assert.equal(lib.length, 30);
      assert.ok(lib.every((c) => c.type === 'land' || c.type === 'creature'), 'keine zielenden Zauber');
      assert.deepEqual(lib.map((c) => c.name), opponentLibrary(color).map((c) => c.name));
      assert.ok(lib.filter((c) => c.type === 'land').every((l) => l.produces[0] === color));
    }
    assert.throws(() => opponentLibrary('X'), RangeError);
  });

  test('Spielstart: 7 Karten, Gegner-Bibliothek ungemischt, Spieler gemischt nach Seed', () => {
    const deck = deckOf(Array.from({ length: 36 }, (_, i) => mk({ name: 'Ogre ' + i, cost: '{2}{R}' })));
    const a = game.createGame({ deck, opponent: 'G', seed: 3 });
    const b = game.createGame({ deck, opponent: 'G', seed: 3 });
    const c = game.createGame({ deck, opponent: 'G', seed: 4 });
    assert.equal(a.player.hand.length, 7);
    assert.equal(a.opp.hand.length, 7);
    assert.deepEqual(a.player.hand.map((x) => x.name), b.player.hand.map((x) => x.name));
    assert.notDeepEqual(a.player.library.map((x) => x.name), c.player.library.map((x) => x.name));
    assert.deepEqual(a.opp.hand.map((x) => x.name), opponentLibrary('G').slice(0, 7).map((x) => x.name));
    assert.deepEqual(a.opp.hand.map((x) => x.name), c.opp.hand.map((x) => x.name), 'Gegner unabhängig vom Seed');
    assert.throws(() => game.createGame({ deck, opponent: 'Q' }));
  });

  test('Ganze Partie ist reproduzierbar (gleiche Aktionen = gleicher Verlauf) und endet', () => {
    const deck = deckOf(Array.from({ length: 36 }, (_, i) => mk({ name: 'Ogre', cost: '{2}{R}', p: 2, t: 2 })));
    const play = (seed) => {
      const s = game.createGame({ deck, opponent: 'R', seed });
      let guard = 0;
      while (!s.winner && guard++ < 300) {
        for (const c of [...s.player.hand]) game.playCard(s, c.uid);
        const att = s.player.battlefield.filter(game.canAttack).map((c) => c.uid);
        if (att.length) game.declareAttack(s, att);
        game.endTurn(s);
        if (s.step === 'block') {
          const attacker = s.opp.battlefield.find((c) => c.attacking);
          const blocker = s.player.battlefield.find((c) => game.canBlock(c, attacker));
          game.assignBlocks(s, blocker ? { [attacker.uid]: blocker.uid } : {});
        }
      }
      return s;
    };
    const x = play(11);
    const y = play(11);
    assert.ok(x.winner, 'Partie endet');
    assert.deepEqual(x.log, y.log);
    assert.ok(x.log.length > 10);
  });

  test('Land nur einmal pro Zug, Mana nötig, Einsatzverzögerung, Eile', () => {
    const s = game.createGame({ deck: deckOf([mk({ name: 'Ogre', cost: '{1}{R}' })], 30), opponent: 'W', seed: 1 });
    s.player.hand = [];
    const l1 = { ...mountain(), uid: 'L1', owner: 'player', tapped: false, sick: true, damage: 0 };
    const l2 = { ...mountain(), uid: 'L2', owner: 'player', tapped: false, sick: true, damage: 0 };
    const ogre = { ...mk({ name: 'Ogre', cost: '{1}{R}' }), uid: 'C1', owner: 'player', tapped: false, sick: true, damage: 0 };
    s.player.hand.push(l1, l2, ogre);
    assert.equal(game.canPlay(s, 'C1'), false, 'kein Mana');
    assert.equal(game.playCard(s, 'L1'), true);
    assert.equal(game.playCard(s, 'L2'), false, 'nur ein Land pro Zug');
    put(s, 'player', mountain());
    assert.equal(game.playCard(s, 'C1'), true);
    const placed = s.player.battlefield.find((c) => c.uid === 'C1');
    assert.equal(game.canAttack(placed), false, 'Einsatzverzögerung');
    assert.equal(game.canAttack({ ...placed, keywords: ['Haste'] }), true, 'Eile');
    assert.equal(game.canAttack({ ...placed, sick: false, keywords: ['Defender'] }), false, 'Verteidiger');
    assert.ok(s.player.battlefield.filter((c) => c.type === 'land').every((l) => l.tapped));
  });

  test('Kampf: Gegner blockt nur sinnvoll, Fliegend/Reichweite, Todesberührung, Lebensverknüpfung, Trampel, Wachsamkeit', () => {
    const s = game.createGame({ deck: deckOf([], 40), opponent: 'G', seed: 1 });
    const big = put(s, 'opp', mk({ name: 'Wall', p: 0, t: 5 }));
    const flyer = put(s, 'player', mk({ name: 'Bird', p: 2, t: 1, kw: ['Flying', 'Lifelink', 'Vigilance'] }));
    const bear = put(s, 'player', mk({ name: 'Bear', p: 2, t: 2 }));
    // Wall (0/5) überlebt den Bären → blockt ihn; den Flieger kann sie nicht blocken.
    assert.deepEqual(game.opponentBlocks(s, [flyer, bear]), { [bear.uid]: big.uid });
    game.declareAttack(s, [flyer.uid, bear.uid]);
    assert.equal(s.life.opp, 18, 'nur der Flieger trifft');
    assert.equal(s.life.player, 22, 'Lebensverknüpfung');
    assert.equal(flyer.tapped, false, 'Wachsamkeit');
    assert.equal(bear.tapped, true);
    assert.equal(s.step, 'main2');
    // Todesberührung + Trampel
    const s2 = game.createGame({ deck: deckOf([], 40), opponent: 'G', seed: 1 });
    const blocker = put(s2, 'opp', mk({ name: 'Giant', p: 1, t: 6 }));
    const rat = put(s2, 'player', mk({ name: 'Rat', p: 3, t: 1, kw: ['Deathtouch', 'Trample'] }));
    s2.life.opp = 3; // tödlich → Gegner muss blocken
    game.declareAttack(s2, [rat.uid]);
    assert.ok(s2.opp.graveyard.some((c) => c.uid === blocker.uid), 'Todesberührung tötet');
    assert.equal(s2.life.opp, 1, 'Trampel: 1 Schaden reicht dem Blocker, 2 gehen durch');
    assert.ok(s2.player.graveyard.some((c) => c.uid === rat.uid), 'Rat stirbt am Blocker');
    // Reichweite blockt Flieger
    assert.equal(game.canBlock(mk({ name: 'Spider', kw: ['Reach'] }), mk({ name: 'B', kw: ['Flying'] })), true);
    assert.equal(game.canBlock({ ...mk({ name: 'Goblin' }), cantBlock: true }, mk({ name: 'X' })), false);
  });

  test('Gegnerzug: Land, Kreaturen in fester Reihenfolge, Angriff, Spieler blockt', () => {
    const s = game.createGame({ deck: deckOf([], 40), opponent: 'R', seed: 5 });
    game.endTurn(s); // Gegner Zug 1: Mountain + Raging Goblin (Eile) greift an
    assert.match(s.log.join('\n'), /Gegner spielt Mountain[\s\S]*Gegner wirkt Raging Goblin/);
    assert.equal(s.life.player, 19, 'Eile-Goblin greift sofort an');
    assert.equal(s.active, 'player');
    assert.equal(s.turn, 2);
    // Jetzt hat der Spieler einen Blocker
    const wall = put(s, 'player', mk({ name: 'Wall', p: 1, t: 4 }));
    game.endTurn(s);
    const goblin = s.opp.battlefield.find((c) => c.name === 'Raging Goblin');
    assert.ok(!goblin.attacking, 'greift nicht in einen sicheren tödlichen Blocker');
    assert.ok(wall);
    // Block-Schritt wird angeboten, wenn Gegner angreift und der Spieler blocken kann
    const s3 = game.createGame({ deck: deckOf([], 40), opponent: 'R', seed: 5 });
    put(s3, 'opp', mk({ name: 'Ogre', p: 3, t: 3 }));
    const chump = put(s3, 'player', mk({ name: 'Chump', p: 1, t: 1 }));
    game.endTurn(s3);
    assert.equal(s3.step, 'block');
    const att = s3.opp.battlefield.find((c) => c.name === 'Ogre');
    assert.equal(game.assignBlocks(s3, { [att.uid]: chump.uid, bogus: 'x' }), true);
    assert.ok(s3.player.graveyard.some((c) => c.uid === chump.uid));
    assert.equal(s3.step, 'main');
    assert.equal(game.assignBlocks(s3, {}), false, 'nur im Block-Schritt');
  });

  test('Handwerkzeuge, Niederlage durch Leben und leere Bibliothek, Zuglimit', () => {
    const s = game.createGame({ deck: deckOf([], 10), opponent: 'W', seed: 2 });
    const v = put(s, 'opp', mk({ name: 'Victim', p: 2, t: 2 }));
    game.manualDamage(s, v.uid, 2);
    assert.ok(s.opp.graveyard.includes(v));
    game.manualGainLife(s, 5);
    assert.equal(s.life.player, 25);
    const n = s.player.hand.length;
    game.manualDraw(s);
    assert.equal(s.player.hand.length, n + 1);
    const w = put(s, 'player', mk({ name: 'Mine' }));
    game.manualDestroy(s, w.uid);
    assert.ok(s.player.graveyard.includes(w));
    assert.equal(game.manualDestroy(s, 'nope'), false);
    game.manualDamage(s, 'opp', 500);
    assert.equal(s.life.opp, 20 - 99, 'Menge wird begrenzt');
    assert.equal(s.winner, 'player');
    assert.equal(game.endTurn(s), false, 'nach Spielende keine Aktionen');
    const d = game.createGame({ deck: deckOf([], 8), opponent: 'W', seed: 2 });
    game.endTurn(d); game.assignBlocks(d, {});
    game.endTurn(d); game.assignBlocks(d, {});
    assert.equal(d.winner, 'opp');
    assert.match(d.log.join('\n'), /kann keine Karte mehr ziehen|Lebenspunkte/);
  });
});

describe('Repository 2.0', () => {
  test('Decks speichern, laden, auflisten, löschen (mit Ereignissen)', async () => {
    const { repo, tick } = await makeRepo();
    const events = [];
    repo.bus.on('decks', (id) => events.push(id));
    const d1 = await repo.saveDeck(decks.newDeck({ name: 'Eins', id: 'd-one1234' }));
    tick(1000);
    await repo.saveDeck(decks.newDeck({ name: 'Zwei', id: 'd-two1234' }));
    assert.deepEqual((await repo.listDecks()).map((d) => d.name), ['Zwei', 'Eins']);
    assert.equal((await repo.getDeck('d-one1234')).name, 'Eins');
    await assert.rejects(repo.saveDeck({ id: 'kaputt' }), /Ungültiges Deck/);
    await repo.deleteDeck(d1.id);
    assert.equal(await repo.getDeck(d1.id), null);
    assert.deepEqual(events, ['d-one1234', 'd-two1234', 'd-one1234']);
  });

  test('ownedCopies, cardLookup, findCardByName (deutsch/englisch/online mit Cache), knownFormats', async () => {
    const { repo, calls } = await makeRepo();
    const aaa = await repo.getSetPrints('aaa');
    await repo.setCount(aaa[0], 'nonfoil', 2);
    await repo.setCount(aaa.find((p) => p.cn === '301'), 'foil', 1);
    assert.equal(repo.ownedCopies(slim(1).identity), 3, 'alle Varianten zusammen');
    const lookup = await repo.cardLookup();
    const bolt = lookup.get(slim(1).identity);
    assert.equal(bolt.legalities.standard, 'legal');
    assert.equal((await repo.findCardByName('Blitzschlag')).name, 'Lightning Bolt');
    assert.equal((await repo.findCardByName('delver of secrets')).name, 'Delver of Secrets // Insectile Aberration');
    const before = calls.length;
    const lions = await repo.findCardByName('Savannah Lions');
    assert.equal(lions.name, 'Savannah Lions');
    await repo.findCardByName('Savannah Lions');
    assert.equal(calls.length, before + 1, 'zweites Mal aus dem Cache');
    assert.equal(await repo.findCardByName('Gibt es nicht'), null);
    assert.equal(await repo.findCardByName(''), null);
    assert.equal(await repo.findCardByName('Lions', { online: false }), null);
    assert.ok((await repo.knownFormats()).includes('pauper'));
    assert.ok(!(await repo.knownFormats()).includes('alchemy'));
    assert.equal(flattenSummary({ identity: 'x', name: 'n', standard: {} }).legalities.constructor, Object);
  });

  test('Bannlisten laden und wirken sofort', async () => {
    const { repo } = await makeRepo({ bans: { modern: [uuid(1001)] } });
    await repo.getSetPrints('aaa');
    const list = await repo.refreshBanlists({ formats: ['modern', 'vintage', 'standard'] });
    assert.deepEqual(list.formats.modern.banned, [uuid(1001)]);
    assert.deepEqual(list.formats.vintage.restricted.sort(), [uuid(1004), uuid(1013)]);
    assert.deepEqual(list.formats.standard.banned, []);
    const lookup = await repo.cardLookup();
    assert.equal(formats.effectiveLegality(lookup.get(slim(1).identity), 'modern', await repo.getBanlist()), 'banned');
    await assert.rejects(repo.api.fetchBanlist('BAD FORMAT'), /Ungültiges Format/);
  });

  test('Wöchentliches Update: fällig nach 7 Tagen, neue Sets, Bannlisten, veraltete Sets, Ergebnis', async () => {
    const { repo, tick } = await makeRepo();
    assert.equal(await repo.updateDue(), true, 'noch nie aktualisiert');
    await repo.refreshSets();
    await repo.getSetPrints('aaa');
    const r1 = await repo.runWeeklyUpdate();
    assert.equal(r1.skipped, undefined);
    assert.ok(r1.banlists > 5);
    assert.equal(await repo.updateDue(), false);
    assert.deepEqual(await repo.runWeeklyUpdate(), { skipped: true });
    // Eine Woche später: neues Set ist erschienen, AAA ist veraltet
    tick(WEEK_MS + 1000);
    repo.api = fakeApi({ extraSets: [{ object: 'set', code: 'nnn', name: 'Neues Set', set_type: 'expansion', released_at: '2026-12-01', card_count: 0, digital: false }, { object: 'set', code: 'ccc', name: 'Brandneu', set_type: 'expansion', released_at: '2026-11-28', card_count: 5, digital: false }] }).api;
    assert.equal(await repo.updateDue(), true);
    const progress = [];
    const r2 = await repo.runWeeklyUpdate({ onProgress: (p) => progress.push(p.text) });
    assert.deepEqual(r2.newSets, ['ccc'], 'neues Papier-Set erkannt');
    assert.ok(repo.isSetLoaded('ccc'), 'neues Set automatisch geladen');
    assert.ok(r2.refreshed >= 2, 'AAA neu geladen + neues Set');
    assert.equal(r2.remaining, 0);
    assert.ok(progress.includes('Fertig'));
    assert.ok((await repo.lastUpdate()) > 0);
    await repo.updateSettings({ autoUpdate: false });
    tick(WEEK_MS * 2);
    assert.equal(await repo.updateDue(), false, 'abschaltbar');
    const forced = await repo.runWeeklyUpdate({ force: true });
    assert.equal(forced.skipped, undefined, 'manuell immer möglich');
  });

  test('Set-Fortschritt (auch ungeladen), Sortierung nach Gesammeltem, Statistik', async () => {
    const { repo } = await makeRepo();
    await repo.refreshSets();
    const bbb = await repo.getSetPrints('bbb');
    repo.printCache.clear();
    await repo.setCount(bbb.find((p) => p.cn === '13'), 'nonfoil', 3);
    // BBB ist geladen (1 von 3), AAA nicht (Counterspell-Identität aus BBB zählt erst nach dem Laden)
    assert.deepEqual(repo.progressOf('bbb'), { owned: 1, total: 3, percent: 33.3, estimated: false });
    const aaa = repo.progressOf('aaa');
    assert.equal(aaa.estimated, true);
    assert.equal(aaa.total, 7, 'Set-Größe laut Scryfall');
    assert.deepEqual(repo.setsByProgress().map((x) => x.set.code), ['bbb', 'aaa']);
    const aaaPrints = await repo.getSetPrints('aaa');
    await repo.setCount(aaaPrints.find((p) => p.cn === '1'), 'nonfoil', 1);
    await repo.setCount(aaaPrints.find((p) => p.cn === '2'), 'nonfoil', 1);
    assert.deepEqual(repo.setsByProgress().map((x) => x.set.code), ['aaa', 'bbb'], 'meiste Karten oben');
    const st = await repo.setStats('aaa');
    assert.equal(st.total, 6);
    assert.equal(st.ownedCount, 3, 'Counterspell aus BBB zählt identisch');
    assert.deepEqual(st.byRarity.rare, { owned: 1, total: 1 });
    assert.deepEqual(st.byRarity.uncommon, { owned: 1, total: 1 });
    assert.equal(st.copies, 2, 'Exemplare aus diesem Set');
    assert.equal(st.missing.length, 3);
    assert.equal(st.owned.find((o) => o.group.name === 'Counterspell').copies, 3);
  });

  test('Backup enthält Decks; v1-Sicherung wird migriert; Ersetzen löscht Decks', async () => {
    const a = await makeRepo();
    await a.repo.saveDeck(decks.newDeck({ name: 'Mein Deck', id: 'd-backup1', format: 'modern' }));
    const json = await a.repo.exportJson();
    assert.equal(JSON.parse(json).schema, config.EXPORT_SCHEMA_VERSION);
    const b = await makeRepo();
    await b.repo.saveDeck(decks.newDeck({ name: 'Alt', id: 'd-oldone1' }));
    await b.repo.importJson(json, 'merge');
    assert.deepEqual((await b.repo.listDecks()).map((d) => d.name).sort(), ['Alt', 'Mein Deck']);
    await b.repo.importJson(json, 'replace');
    assert.deepEqual((await b.repo.listDecks()).map((d) => d.name), ['Mein Deck']);
    const v1 = await buildExport({ entries: [], packs: [], settings: {} });
    const doc = { ...v1, schema: 1, data: { entries: [], packs: [], settings: {} } };
    doc.checksum = await sec.sha256Hex(JSON.stringify(doc.data));
    const res = await parseImport(JSON.stringify(doc));
    assert.equal(res.ok, true);
    assert.deepEqual(res.data.decks, []);
    await b.repo.wipeAll();
    assert.deepEqual(await b.repo.listDecks(), []);
  });
});

test('IndexedDB: Upgrade von Version 1 auf 3 behält Sammlung, legt Decks/Oracle an, verwirft alten Karten-Cache', async () => {
  const name = 'upgrade-' + Math.random();
  await new Promise((resolve, reject) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const s of ['meta', 'sets', 'cards', 'setStatus', 'identities', 'collection', 'packs']) {
        const def = STORES[s] || { keyPath: 'identity' };
        const st = db.createObjectStore(s, { keyPath: def.keyPath, autoIncrement: !!def.autoIncrement });
        for (const [i, p] of Object.entries(def.indexes || {})) st.createIndex(i, p);
      }
      r.transaction.objectStore('collection').put({ id: uuid(1), identity: 'id-1', counts: { nonfoil: 2, foil: 0, etched: 0 } });
      r.transaction.objectStore('cards').put({ id: uuid(2), set: 'aaa', identity: 'id-2', name: 'alt und groß' });
      r.transaction.objectStore('identities').put({ identity: 'id-2' });
    };
    r.onsuccess = () => { r.result.close(); resolve(); };
    r.onerror = () => reject(r.error);
  });
  const db = await IndexedDbAdapter.open(indexedDB, name);
  assert.equal((await db.get('collection', uuid(1))).counts.nonfoil, 2, 'Sammlung bleibt erhalten');
  await db.put('decks', { id: 'd-x123456', name: 'x', cards: [] });
  assert.equal(await db.count('decks'), 1);
  assert.equal(await db.count('cards'), 0, 'alter, großer Karten-Cache verworfen');
  assert.equal(db.db.objectStoreNames.contains('identities'), false);
  assert.equal(db.db.objectStoreNames.contains('oracle'), true);
  assert.equal(db.db.objectStoreNames.contains('expenses'), true, 'Ausgaben-Store (v4)');
  assert.equal(db.db.version, config.DB_VERSION);
});

describe('Oberfläche 2.0', () => {
  let dom;
  let ui;
  const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));

  before(async () => {
    dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { url: 'https://localhost/#/sets', virtualConsole: new VirtualConsole(), pretendToBeVisual: true });
    for (const k of ['window', 'document', 'Node', 'HTMLElement', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle']) {
      globalThis[k] = k === 'window' ? dom.window : dom.window[k];
    }
    dom.window.scrollTo = () => {};
    ui = {
      dom: await import('../src/ui/dom.js'),
      app: await import('../src/ui/app.js'),
      binder: await import('../src/ui/components/binder.js'),
      install: await import('../src/ui/install.js'),
      banner: await import('../src/ui/components/installBanner.js'),
      stats: await import('../src/ui/components/setStats.js'),
    };
  });

  test('cssUrl/binder: nur erlaubte Bilder als Hintergrund, keine CSS-Injektion', () => {
    assert.equal(ui.dom.cssUrl('https://svgs.scryfall.io/sets/aaa.svg?1'), 'url("https://svgs.scryfall.io/sets/aaa.svg?1")');
    assert.equal(ui.dom.cssUrl('https://evil.example/x.svg'), null);
    assert.equal(ui.dom.cssUrl('https://svgs.scryfall.io/a.svg");background:url(x'), null);
    assert.equal(ui.dom.cssUrl('https://svgs.scryfall.io/a b.svg'), null);
    const b = ui.binder.binder({ logo: 'https://svgs.scryfall.io/sets/aaa.svg', title: 'AAA' }, ui.dom.h('p', { text: 'x' }));
    assert.ok(b.classList.contains('with-logo'));
    assert.equal(b.querySelectorAll('.binder-rings span').length, 3);
    assert.equal(b.querySelector('.binder-pages p').textContent, 'x');
    const evil = ui.binder.binder({ logo: 'https://evil.example/x.svg' });
    assert.equal(evil.style.getPropertyValue('--binder-logo'), '');
  });

  test('Installieren: Ein-Klick-Knopf, wenn der Browser es anbietet; Hinweis auf Android; versteckt wenn installiert', async () => {
    const listeners = {};
    const fakeWin = {
      navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130' },
      matchMedia: () => ({ matches: false }),
      addEventListener: (t, fn) => { listeners[t] = fn; },
    };
    const inst = ui.install.createInstaller(fakeWin);
    assert.equal(inst.available, false);
    assert.equal(inst.isAndroid, true);
    const toasts = [];
    const banner = ui.banner.installBanner({ installer: inst, toast: (m) => toasts.push(m) });
    assert.match(banner.textContent, /App installieren/);
    assert.equal(banner.querySelector('button'), null, 'noch kein Ein-Klick');
    let prompted = 0;
    listeners.beforeinstallprompt({ preventDefault() {}, prompt: async () => { prompted++; }, userChoice: Promise.resolve({ outcome: 'accepted' }) });
    assert.equal(inst.available, true);
    const btn = banner.querySelector('.btn-install');
    assert.match(btn.textContent, /App installieren/);
    btn.click();
    await wait(10);
    assert.equal(prompted, 1);
    assert.equal(inst.available, false);
    assert.match(toasts[0], /installiert/);
    assert.equal(await inst.install(), 'unavailable');
    const installedWin = { ...fakeWin, matchMedia: () => ({ matches: true }), addEventListener() {} };
    assert.equal(ui.banner.installBanner({ installer: ui.install.createInstaller(installedWin), toast() {} }).hidden, true);
    const desktop = { ...fakeWin, navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }, addEventListener() {} };
    assert.equal(ui.banner.installBanner({ installer: ui.install.createInstaller(desktop), toast() {} }).hidden, true);
  });

  describe('App: Sets, Statistik, Decks, Testspiel', () => {
    let repo;
    const root = () => document.getElementById('app');
    const go = async (hash, ms = 80) => { dom.window.location.hash = hash; await wait(ms); };
    const btn = (scope, text) => [...scope.querySelectorAll('button, a')].find((b) => b.textContent.trim().startsWith(text));

    before(async () => {
      ({ repo } = await makeRepo());
      await repo.refreshSets();
      const aaa = await repo.getSetPrints('aaa');
      await repo.getSetPrints('bbb');
      await repo.setCount(aaa.find((p) => p.cn === '1'), 'nonfoil', 4);
      await repo.setCount(aaa.find((p) => p.cn === '280'), 'nonfoil', 2);
      await repo.setCount(aaa.find((p) => p.cn === '3'), 'nonfoil', 1);
      ui.app.createApp({ root: root(), repo, win: dom.window, installer: { available: false, installed: true, isAndroid: false, onChange() {} } });
      await wait(80);
    });

    test('Sets: meiste Karten oben, Balken mit "x von y", Binder-Rücken', async () => {
      await go('#/sets');
      const rows = [...root().querySelectorAll('.set-row')];
      assert.deepEqual(rows.map((r) => r.getAttribute('href')), ['#/set/aaa', '#/set/bbb']);
      assert.match(rows[0].querySelector('.set-count').textContent, /^3 von 6 · 50 %/);
      assert.match(rows[1].querySelector('.set-count').textContent, /^2 von 3/);
      assert.ok(rows.every((r) => r.querySelector('.progress') && r.classList.contains('binder-spine')));
      assert.equal(rows[0].querySelector('[role=progressbar]').getAttribute('aria-valuenow'), '50');
      assert.match(root().querySelector('.summary').textContent, /7 Exemplare/);
    });

    test('Set-Statistik: Seltenheiten, Exemplare, fehlende Karten und Anzahl je Karte', async () => {
      await go('#/set/aaa');
      btn(root(), '📊 Statistik').click();
      await wait(60);
      const sheet = document.querySelector('.panel-sheet');
      const rows = [...sheet.querySelectorAll('.stats-table:not(.stats-colors) tbody tr')].map((tr) => tr.textContent);
      assert.deepEqual(rows, ['Common1 von 3', 'Uncommon1 von 1', 'Rare1 von 1', 'Mythic0 von 1']);
      const colors = [...sheet.querySelectorAll('.stats-colors tbody tr')].map((tr) => tr.textContent);
      assert.deepEqual(colors, ['Blau1 von 2', 'Rot1 von 1', 'Grün0 von 1', 'Mehrfarbig0 von 1', 'Länder1 von 1']);
      // Farbleiste direkt im Set-Kopf
      assert.deepEqual([...root().querySelectorAll('.set-head .color-chip')].map((c) => c.getAttribute('aria-label')),
        ['Blau: 1 von 2', 'Rot: 1 von 1', 'Grün: 0 von 1', 'Mehrfarbig: 0 von 1', 'Länder: 1 von 1']);
      assert.equal(root().querySelectorAll('.set-head .color-chip.done').length, 2);
      assert.match(sheet.querySelector('tfoot').textContent, /3 von 6/);
      assert.match(sheet.querySelector('.stat-tiles').textContent, /7Exemplare aus diesem Set/);
      btn(sheet, 'Fehlende anzeigen').click();
      assert.match(sheet.querySelector('.stats-list h3').textContent, /Fehlende Karten \(3\)/);
      assert.match(sheet.querySelector('.stats-list').textContent, /Boros Charm/);
      btn(sheet, 'Gesammelte mit Anzahl').click();
      assert.match(sheet.querySelector('.stats-list').textContent, /Blitzschlag4×/);
      btn(sheet, 'Fehlende anzeigen').click();
      btn(sheet, 'Fehlende im Binder zeigen').click();
      await wait(20);
      assert.equal(root().querySelectorAll('.tile').length, 3, 'Binder zeigt nur fehlende');
      assert.match(root().querySelector('.filter-summary').textContent, /Fehlen noch/);
    });

    test('Kartendetails: Varianten als beschriftete Bilder (Normal/Holo)', async () => {
      root().querySelector('.filter-summary .link-btn').click();
      root().querySelector('.tile[aria-label^="Blitzschlag"]').click();
      await wait(60);
      const labels = [...document.querySelectorAll('.panel-sheet .finish-label')].map((l) => l.textContent);
      assert.ok(labels.includes('Normal') && labels.includes('Holo'));
      document.querySelector('.panel-sheet [aria-label="Schließen"]').click();
    });

    test('Decks: neues Deck anlegen, Karten hinzufügen, rote Markierung bei nicht erlaubten Karten, Export', async () => {
      await go('#/decks');
      assert.match(root().textContent, /Noch keine Decks/);
      root().querySelector('.app-header .btn-primary').click();
      await wait(40);
      const dlg = document.querySelector('.panel-dialog');
      dlg.querySelector('input').value = 'Rot <script>';
      const sel = dlg.querySelector('select');
      assert.ok([...sel.options].some((o) => o.value === 'commander'));
      sel.value = 'modern';
      btn(dlg, 'Anlegen').click();
      await wait(120);
      assert.match(dom.window.location.hash, /^#\/deck\/d-/);
      assert.equal(root().querySelector('.deck-name').value, 'Rot <script>');
      assert.equal(document.querySelector('script'), null);
      // Pool zeigt eigene Karten (+ Standardländer)
      const tiles = [...root().querySelectorAll('.tile')].map((t) => t.getAttribute('aria-label'));
      assert.ok(tiles.some((t) => t.startsWith('Blitzschlag')));
      assert.ok(tiles.some((t) => t.startsWith('Gegenzauber') && /Nicht erlaubt/.test(t)), 'Counterspell ist in Modern rot markiert');
      assert.ok(root().querySelector('.tile.illegal .illegal-overlay'));
      assert.ok(!tiles.some((t) => t.startsWith('Boros')), 'nicht gesammelte Karten ausgeblendet');
      root().querySelector('.check input').click();
      await wait(20);
      assert.ok([...root().querySelectorAll('.tile')].some((t) => t.getAttribute('aria-label').startsWith('Boros')), 'Schalter zeigt alle');
      // Blitzschlag 4× ins Hauptdeck
      root().querySelector('.tile[aria-label^="Blitzschlag"]').click();
      await wait(30);
      const sheet = document.querySelector('.panel-sheet');
      assert.match(sheet.textContent, /Modern: Legal/);
      assert.match(sheet.textContent, /In deiner Sammlung: 4×/);
      for (let i = 0; i < 5; i++) { sheet.querySelector('[aria-label="Hauptdeck: eine mehr"]').click(); await wait(25); }
      sheet.querySelector('[aria-label="Sideboard: eine mehr"]').click();
      await wait(30);
      btn(sheet, 'Fertig').click();
      const deck = (await repo.listDecks())[0];
      assert.deepEqual(deck.cards.map((c) => [c.qty, c.zone]), [[5, 'main'], [1, 'side']]);
      assert.match(root().querySelector('.deck-problems').textContent, /Problem/);
      assert.match(root().querySelector('.deck-problems').textContent, /6 Exemplare, erlaubt sind 4/);
      assert.match(root().querySelector('.deck-problems').textContent, /nur 4 in der Sammlung/);
      assert.ok(root().querySelector('.tile[aria-label^="Blitzschlag"] .badge-deck'));
      // Deckliste
      btn(root(), 'Deckliste').click();
      await wait(20);
      assert.match(root().querySelector('.deck-zone').textContent, /Hauptdeck \(5\)/);
      assert.ok(root().querySelector('.deck-line.illegal'));
      root().querySelector('.deck-line [aria-label="Lightning Bolt entfernen"]').click();
      await wait(40);
      assert.equal((await repo.listDecks())[0].cards.find((c) => c.zone === 'main').qty, 4);
      // Export
      btn(root(), '⇪ Exportieren').click();
      await wait(20);
      assert.equal(document.querySelector('.panel-dialog textarea').value, '4 Lightning Bolt\n\nSideboard\n1 Lightning Bolt\n');
      btn(document.querySelector('.panel-dialog'), 'Schließen').click();
      // Format wechseln: Commander → Regeln ändern sich sofort
      const fmt = root().querySelector('.deck-head select');
      fmt.value = 'commander'; fmt.dispatchEvent(new Event('change'));
      await wait(60);
      assert.match(root().querySelector('.deck-problems').textContent, /Commander braucht einen Commander/);
    });

    test('Decks: Import aus Text (deutsche und englische Namen)', async () => {
      await go('#/decks');
      assert.match(root().querySelector('.deck-row').textContent, /Commander/);
      btn(root(), 'Aus Text importieren').click();
      await wait(40);
      const dlg = document.querySelector('.panel-dialog');
      dlg.querySelector('input').value = 'Import';
      dlg.querySelector('textarea').value = '4 Gegenzauber\n2 Lightning Bolt (AAA) 1\n20 Forest\n\nSideboard\n1 Boros Charm';
      btn(dlg, 'Anlegen').click();
      await wait(150);
      const d = (await repo.listDecks()).find((x) => x.name === 'Import');
      assert.deepEqual(d.cards.map((c) => [c.name, c.qty, c.zone]), [['Counterspell', 4, 'main'], ['Lightning Bolt', 2, 'main'], ['Forest', 20, 'main'], ['Boros Charm', 1, 'side']]);
    });

    test('Testspiel: Gegner wählen, Land spielen, Zug beenden, Verlauf', async () => {
      const d = (await repo.listDecks()).find((x) => x.name === 'Import');
      await go(`#/play/${d.id}`, 120);
      assert.match(root().textContent, /Dein Deck: 26 Karten/);
      assert.equal(root().querySelectorAll('.opp-choice').length, 5);
      root().querySelector('input[aria-label="Seed"]').value = '42';
      root().querySelector('.opp-choice.opp-G').click();
      await wait(60);
      assert.match(root().querySelector('.opp-bar').textContent, /Grün – Große Biester/);
      assert.match(root().querySelector('.turn-info').textContent, /Zug 1 · Dein Zug/);
      assert.equal(root().querySelectorAll('.hand .gcard').length, 7);
      const land = [...root().querySelectorAll('.hand .gcard')].find((c) => /Wald|Forest/.test(c.getAttribute('aria-label')));
      land.click();
      await wait(10);
      assert.match(root().querySelectorAll('.land-summary')[1].textContent, /Länder: 1\/1 frei/);
      btn(root(), 'Zug beenden').click();
      await wait(30);
      assert.match(root().querySelector('.turn-info').textContent, /Zug 2/);
      assert.match(root().querySelector('.game-log').textContent, /Gegner spielt Forest/);
      root().querySelector('.tools summary').click();
      root().querySelector('.tools input').value = '25';
      btn(root(), 'Schaden an Gegner').click();
      await wait(20);
      assert.match(root().querySelector('.result').textContent, /Gewonnen/);
      btn(root(), 'Nochmal').click();
      await wait(20);
      assert.match(root().querySelector('.turn-info').textContent, /Zug 1/);
    });
  });
});

// ============================================================================================
// 3.0: Kompaktes Format (nur Deutsch), Kartenpaket, Builder
// ============================================================================================
describe('Kompaktes Format (Codec)', () => {
  test('Bild-Links werden verkürzt und exakt wiederhergestellt; fremde Formate geprüft', () => {
    const id = 'abcdef01-2345-6789-abcd-ef0123456789';
    const img = { s: `https://cards.scryfall.io/small/front/a/b/${id}.jpg?1700000000`, n: `https://cards.scryfall.io/normal/front/a/b/${id}.jpg?1700000000` };
    assert.equal(codec.encodeImage(img, id), 'f1700000000');
    assert.deepEqual(codec.decodeImage('f1700000000', id), img);
    const other = codec.encodeImage(img, uuid(1));
    assert.equal(other, `f1700000000:${id}`);
    assert.deepEqual(codec.decodeImage(other, uuid(1)), img);
    const back = codec.decodeImage('b5:' + id, null);
    assert.match(back.n, /\/normal\/back\/a\/b\//);
    const odd = { s: 'https://cards.scryfall.io/x/y.jpg', n: 'https://cards.scryfall.io/x/z.jpg' };
    assert.deepEqual(codec.encodeImage(odd, id), odd);
    assert.equal(codec.decodeImage({ s: 'https://evil.example/x.jpg' }, id), null);
    assert.equal(codec.decodeImage('f123:../../x', id), null);
    assert.equal(codec.decodeImage('zzz', id), null);
    assert.equal(codec.encodeImage(null, id), null);
  });

  test('Legalitäten kompakt inkl. unbekannter neuer Formate, ohne digitale', () => {
    const leg = { standard: 'legal', modern: 'banned', vintage: 'restricted', pauper: 'not_legal', newformat: 'legal', alchemy: 'legal', historic: 'banned' };
    const enc = codec.encodeLegalities(leg);
    assert.deepEqual(enc, ['LNBNRNNNNNNNN', { newformat: 'L' }]);
    const dec = codec.decodeLegalities(enc);
    assert.equal(dec.modern, 'banned');
    assert.equal(dec.vintage, 'restricted');
    assert.equal(dec.newformat, 'legal');
    assert.equal(dec.alchemy, undefined);
    assert.equal(codec.decodeLegalities('LX')['pioneer'], undefined, 'ungültige Zeichen ignoriert');
  });

  test('Deckregeln aus englischem Text vorberechnet (beliebig viele, bis zu sieben, Commander)', () => {
    assert.equal(codec.deckLimitFromText('A deck can have any number of cards named Rats.'), 0);
    assert.equal(codec.deckLimitFromText('A deck can have up to seven cards named Seven Dwarves.'), 7);
    assert.equal(codec.deckLimitFromText('Flying'), null);
    const o = codec.decodeOracle(codec.encodeOracle({ identity: 'id-00000000000001', name: 'Rats', typeLine: 'Creature', oracleText: 'A deck can have any number of cards named Rats.', legalities: {} }));
    assert.equal(formats.copyLimit({ ...o, standard: null }, 'modern', 'legal'), null, 'Flag wirkt ohne englischen Text');
    const t = codec.decodeOracle(codec.encodeOracle({ identity: 'id-00000000000002', name: 'T', typeLine: 'Legendary Planeswalker', oracleText: 'T can be your commander.', legalities: {}, de: { name: 'T', text: 'T kann dein Commander sein.' } }));
    assert.equal(t.enText, '', 'englischer Text entfällt bei deutscher Version');
    assert.equal(formats.canBeCommander(t), true);
  });

  test('Druck + Oracle: verlustfrei für die App, nur Deutsch gespeichert, deutlich kleiner', () => {
    for (const p of [...setPrints('aaa'), ...setPrints('bbb')]) {
      const o = codec.decodeOracle(codec.encodeOracle(p));
      const back = codec.decodePrint(codec.encodePrint(p), o, { name: p.setName, released: p.released });
      for (const k of ['id', 'identity', 'name', 'set', 'cn', 'rarity', 'finishes', 'frameEffects', 'borderColor', 'fullArt', 'promo', 'promoTypes', 'isStandard', 'typeLine', 'cmc', 'manaCost', 'colors', 'keywords', 'power', 'toughness', 'producedMana', 'prices', 'artist']) {
        assert.deepEqual(back[k], p[k], `${p.name} ${k}`);
      }
      assert.deepEqual(variants.variantTags(back), variants.variantTags(p));
      assert.equal(variants.printScore(back), variants.printScore(p));
      assert.equal(back.legalities.standard, p.legalities.standard);
      if (p.de) {
        assert.equal(back.de.name, p.de.name);
        assert.equal(back.oracleText, '', 'kein englischer Regeltext, wenn Deutsch vorhanden');
        if (p.de.img) assert.deepEqual(back.de.img, p.de.img);
        if (p.de.img) assert.equal(codec.encodePrint(p).i, undefined, 'kein englisches Bild gespeichert');
      } else {
        assert.equal(back.oracleText, p.oracleText, 'Englisch als Ersatz');
        assert.deepEqual(back.img, p.img);
      }
    }
    const all = [...setPrints('aaa'), ...setPrints('bbb')];
    const before = JSON.stringify(all).length;
    const after = JSON.stringify(all.map(codec.encodePrint)).length + JSON.stringify(buildGroups(all, 'global').map((g) => codec.encodeOracle(g.standard))).length;
    assert.ok(after < before / 2, `kompakt ${after} vs. vorher ${before}`); // echte Sets: ca. 7× kleiner (gemessen an Foundations)
  });

  test('decodePrint/decodeOracle verwerfen manipulierte Daten', () => {
    const p = setPrints('aaa')[0];
    const o = codec.decodeOracle(codec.encodeOracle(p));
    const r = codec.encodePrint(p);
    assert.equal(codec.decodePrint({ ...r, id: 'x' }, o), null);
    assert.equal(codec.decodePrint({ ...r, set: '../' }, o), null);
    assert.equal(codec.decodePrint({ ...r, identity: 'id-ffffffffffffff' }, o), null, 'Oracle passt nicht');
    assert.equal(codec.decodePrint(r, null), null);
    const evil = codec.decodePrint({ ...r, fe: ['<script>'], bc: 'x"y', p: [-1, 'a', 1e9], a: 'x'.repeat(500) }, o);
    assert.deepEqual(evil.frameEffects, []);
    assert.equal(evil.borderColor, 'black');
    assert.deepEqual([evil.prices.eur, evil.prices.eurFoil, evil.prices.eurEtched], [null, null, null]);
    assert.equal(evil.artist.length, 120);
    assert.equal(codec.decodeOracle({ identity: 'kaputt' }), null);
    const od = codec.decodeOracle({ identity: 'id-00000000000001', n: 'X', co: 'WQ', k: ['a', 5], sets: ['aaa', 'BAD'], rel: 'gestern', cmc: -1 });
    assert.deepEqual([od.colors, od.keywords, od.sets, od.rel], [[], ['a'], ['aaa'], '']);
  });
});

describe('Kartenpaket: Builder', () => {
  test('streamJsonArray: Objekte über Stückgrenzen, Klammern und Escapes in Texten', async () => {
    const objs = [{ a: 'x { y } [z]', b: [1, { c: '"}' }] }, { d: 'back\\slash"quote' }, { e: [] }];
    const text = JSON.stringify(objs, null, 1);
    for (const size of [1, 3, 7, 1000]) {
      const chunks = [];
      for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
      const out = [];
      for await (const o of streamJsonArray(chunks)) out.push(JSON.parse(o));
      assert.deepEqual(out, objs, `Stückgröße ${size}`);
    }
  });

  test('streamJsonLines: eine Karte pro Zeile, auch über Stückgrenzen (Scryfall *.jsonl.gz)', async () => {
    const objs = [{ a: 'x\\ny' }, { b: [1, 2] }, { c: '{ }' }];
    const text = objs.map((o) => JSON.stringify(o)).join('\n') + '\n';
    for (const size of [1, 5, 1000]) {
      const chunks = [];
      for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
      const out = [];
      for await (const o of streamJsonLines(chunks)) out.push(JSON.parse(o));
      assert.deepEqual(out, objs, `Stückgröße ${size}`);
    }
    const noTrailing = [];
    for await (const o of streamJsonLines(['{"x":1}\n{"y":2}'])) noTrailing.push(JSON.parse(o));
    assert.deepEqual(noTrailing, [{ x: 1 }, { y: 2 }]);
  });

  test('buildPackage + writePackage: deutsche Daten, Sets, Oracle, Manifest mit Prüfsummen', async () => {
    const { mkdtempSync, readFileSync, readdirSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const pkg = await buildPackage([...RAW_CARDS, ...RAW_DE, { object: 'card', lang: 'fr', set: 'aaa' }], RAW_SETS);
    assert.equal(pkg.stats.prints, 12, 'nur Papier, nur Englisch als Basis');
    assert.equal(pkg.stats.german, 5);
    assert.deepEqual(pkg.setFiles.map((f) => f.set.code), ['aaa', 'bbb', 'tok']);
    const bolt = pkg.oracle.find((o) => o.identity === slim(1).identity);
    assert.equal(bolt.dn, 'Blitzschlag');
    assert.equal(bolt.x, undefined, 'kein englischer Text bei deutscher Version');
    assert.deepEqual(bolt.sets, ['aaa', 'bbb']);
    assert.equal(bolt.sp.set, 'aaa', 'Übersicht zeigt Druck mit deutscher Version');
    const charm = pkg.oracle.find((o) => o.n === 'Boros Charm');
    assert.equal(charm.x, 'Choose one —', 'Englisch als Ersatz');
    const dir = mkdtempSync(join(tmpdir(), 'pkg-'));
    const m = writePackage(dir, pkg, '2026-12-01T00:00:00.000Z');
    assert.deepEqual(readdirSync(join(dir, 'sets')).sort(), ['aaa.json', 'bbb.json', 'tok.json']);
    const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.format, 1);
    assert.match(manifest.oracle.hash, /^[0-9a-f]{16}$/);
    assert.equal(manifest.sets.find((x) => x.code === 'aaa').prints, 7);
    assert.deepEqual(m.sets.map((x) => x.hash), manifest.sets.map((x) => x.hash));
    const again = writePackage(dir, await buildPackage([...RAW_CARDS, ...RAW_DE], RAW_SETS), 'x');
    assert.deepEqual(again.sets.map((x) => x.hash), m.sets.map((x) => x.hash), 'gleiche Daten = gleiche Prüfsummen');
  });
});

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

describe('Kartenpaket: App', () => {
  test('Paket-Client: Manifest, Oracle, Sets; prüft Pfade, Formate und Antworten', async () => {
    const fx = await packageFixture();
    const m = await fx.client.manifest();
    assert.equal(m.sets.length, 3);
    assert.ok(m.totalBytes > 1000);
    assert.ok((await fx.client.oracle(m.oracle.hash)).length > 5);
    assert.ok(fx.calls.some((u) => u.includes('oracle.json?h=')), 'Cache-Busting über Prüfsumme');
    assert.equal((await fx.client.set(m.sets[0])).length, 7);
    await assert.rejects(fx.client.set({ ...m.sets[0], code: 'bbb' }), PackageError);
    assert.throws(() => createPackageClient({ base: 'https://evil.example/' }), PackageError);
    const none = createPackageClient({ fetchImpl: async () => new Response('', { status: 404 }) });
    assert.equal(await none.manifest(), null);
    const wrong = createPackageClient({ fetchImpl: async () => new Response('{"format":99}', { headers: { 'content-type': 'application/json' } }) });
    await assert.rejects(wrong.manifest(), /unbekanntes Format/);
    const html = createPackageClient({ fetchImpl: async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }) });
    await assert.rejects(html.manifest(), /Dateityp/);
    const evilSets = createPackageClient({ fetchImpl: async () => new Response(JSON.stringify({ format: 1, oracle: { hash: 'abcdef0123456789' }, sets: [{ code: 'aaa', hash: 'abcdef0123456789', file: '../../x.json' }, { code: 'A B', hash: 'x', file: 'sets/x.json' }] }), { headers: { 'content-type': 'application/json' } }) });
    assert.equal((await evilSets.manifest()).sets.length, 0, 'unsichere Einträge verworfen');
    const offline = createPackageClient({ fetchImpl: async () => { throw new TypeError('offline'); } });
    await assert.rejects(offline.manifest(), /Netzwerkfehler/);
  });

  test('installPackage: alle Karten ohne Scryfall-Abfragen, Bannlisten abgeleitet, nur Deutsch gespeichert', async () => {
    const fx = await packageFixture();
    const { repo, apiCalls } = await makePkgRepo(fx);
    const progress = [];
    const r = await repo.installPackage({ onProgress: (p) => progress.push(p.text) });
    assert.equal(r.available, true);
    assert.equal(r.sets, 2, 'Token-Set ist ausgeblendet und wird nicht geladen');
    assert.equal(apiCalls.length, 0, 'keine einzige Scryfall-Abfrage');
    assert.ok(repo.isSetLoaded('aaa') && repo.isSetLoaded('bbb') && !repo.isSetLoaded('tok'));
    assert.deepEqual(repo.sets.map((s) => s.code).sort(), ['aaa', 'bbb', 'tok']);
    assert.ok(progress.some((t) => /Sets: 2 von 2/.test(t)));
    const aaa = await repo.getSetPrints('aaa');
    assert.equal(aaa.find((p) => p.cn === '1').de.name, 'Blitzschlag');
    const stored = await repo.storage.get('cards', uuid(1));
    assert.equal(stored.i, undefined, 'englisches Bild nicht gespeichert');
    assert.ok(stored.di, 'deutsches Bild gespeichert');
    const bl = await repo.getBanlist();
    assert.equal(bl.source, 'package');
    assert.equal(bl.formats.vintage.restricted.length, 1, 'eine Karte (gleicher Text = gleiche Karte)');
    assert.ok([uuid(1004), uuid(1013)].includes(bl.formats.vintage.restricted[0]));
    assert.equal((await repo.getAllSummaries()).length, 7);
    assert.equal((await repo.packageInfo()).generatedAt, '2026-12-01T00:00:00.000Z');
    // Token-Set bei Bedarf aus dem Paket, nicht von Scryfall
    const tok = await repo.getSetPrints('tok');
    assert.equal(tok.length, 1);
    assert.equal(apiCalls.length, 0);
  });

  test('Effizienz: unverändertes Paket wird nicht neu geschrieben, Wochen-Update gilt nach Installation als erledigt', async () => {
    const fx = await packageFixture();
    const { repo, tick } = await makePkgRepo(fx);
    await repo.installPackage();
    assert.equal(repo.oracleCache.size < 5000, true);
    assert.equal(await repo.updateDue(), false, 'direkt nach der Installation kein zweites Update');
    tick(WEEK_MS + 1);
    assert.equal(await repo.updateDue(), true);
    let writes = 0;
    const put = repo.storage.putMany.bind(repo.storage);
    repo.storage.putMany = async (...a) => { writes++; return put(...a); };
    const events = [];
    const off = repo.bus.on('sets', () => events.push('sets'));
    const r = await repo.installPackage();
    off();
    assert.equal(r.unchanged, true);
    assert.equal(writes, 0, 'nichts neu geschrieben');
    assert.deepEqual(events, [], 'Set-Liste nicht neu gezeichnet');
    assert.equal(await repo.updateDue(), false);
  });

  test('Effizienz: Gesamtfortschritt ohne Kartendaten, Sammlungswert mit Preis-Cache', async () => {
    const fx = await packageFixture();
    const { repo } = await makePkgRepo(fx);
    await repo.installPackage();
    const reads = [];
    for (const m of ['getAll', 'getMany']) { const f = repo.storage[m].bind(repo.storage); repo.storage[m] = async (store, ...a) => { reads.push(`${m}:${store}`); return f(store, ...a); }; }
    const before = await repo.overallProgress();
    assert.equal(reads.length, 0, 'kein Lesen der Kartendatenbank');
    const prints = await repo.getSetPrints('aaa');
    await repo.setCount(prints.find((x) => x.cn === '1'), 'nonfoil', 2);
    const after = await repo.overallProgress();
    assert.equal(after.owned, before.owned + 1);
    reads.length = 0;
    const v1 = await repo.collectionValue();
    assert.equal(reads.filter((r) => r === 'getMany:cards').length, 1);
    await repo.setCount(prints.find((x) => x.cn === '1'), 'nonfoil', 3);
    reads.length = 0;
    const v2 = await repo.collectionValue();
    assert.equal(reads.length, 0, 'Preise kommen aus dem Speicher');
    assert.ok(v2.total > v1.total);
  });

  test('Wöchentliches Update über das Paket lädt nur geänderte Sets', async () => {
    const fx = await packageFixture();
    const { repo, tick } = await makePkgRepo(fx);
    await repo.installPackage();
    const callsBefore = fx.calls.length;
    tick(WEEK_MS + 1);
    // Neue Woche: nur BBB hat sich geändert (Preis)
    const changed = RAW_CARDS.map((c) => (c.id === uuid(10) ? { ...c, prices: { ...c.prices, eur: '9.99' } } : c));
    const fx2 = await packageFixture({ cards: [...changed, ...RAW_DE], generatedAt: '2026-12-08T00:00:00.000Z' });
    repo.pkg = fx2.client;
    const r = await repo.runWeeklyUpdate();
    assert.equal(r.package, true);
    assert.equal(r.refreshed, 1, 'nur das geänderte Set');
    assert.ok(fx2.calls.some((u) => u.includes('sets/bbb.json')));
    assert.ok(!fx2.calls.some((u) => u.includes('sets/aaa.json')), 'AAA unverändert – nicht neu geladen');
    assert.equal((await repo.getSetPrints('bbb')).find((p) => p.cn === '10').prices.eur, 9.99);
    assert.equal((await repo.packageInfo()).generatedAt, '2026-12-08T00:00:00.000Z');
    assert.equal(await repo.updateDue(), false);
    assert.ok(callsBefore > 0);
  });

  test('Ohne Paket (z. B. bevor der GitHub-Job lief) funktioniert alles weiter über Scryfall', async () => {
    const none = { client: createPackageClient({ fetchImpl: async () => new Response('', { status: 404 }) }) };
    const { repo, apiCalls } = await makePkgRepo(none);
    assert.equal((await repo.installPackage()).available, false);
    await repo.refreshSets();
    const prints = await repo.getSetPrints('aaa');
    assert.equal(prints.length, 7);
    assert.ok(apiCalls.length > 0);
    const res = await repo.downloadAllSets();
    assert.equal(res.package, undefined);
  });

  test('banlistFromOracle leitet Bann- und Einschränkungslisten ab', () => {
    const recs = [
      codec.encodeOracle({ identity: 'id-00000000000001', oracleId: uuid(1), name: 'A', legalities: { modern: 'banned', vintage: 'restricted' } }),
      codec.encodeOracle({ identity: 'id-00000000000002', oracleId: uuid(2), name: 'B', legalities: { modern: 'legal' } }),
      { identity: 'kaputt' },
    ];
    const bl = banlistFromOracle(recs, 5);
    assert.deepEqual(bl.formats.modern.banned, [uuid(1)]);
    assert.deepEqual(bl.formats.vintage.restricted, [uuid(1)]);
    assert.equal(bl.fetchedAt, 5);
  });

  test('Erster Start: im WLAN automatisch laden, im Mobilfunk erst fragen', async () => {
    const dom = new JSDOM('<!DOCTYPE html><body></body>', { url: 'https://localhost/#/sets' });
    for (const k of ['window', 'document', 'Node', 'HTMLElement', 'Event']) globalThis[k] = k === 'window' ? dom.window : dom.window[k];
    const loader = await import('../src/ui/components/packageLoader.js');
    const fx = await packageFixture();
    const mk = async () => { const { repo } = await makePkgRepo(fx); const toasts = []; return { repo, toasts, ctx: { repo, toast: (m) => toasts.push(m), navigate() {}, confirm: async () => false } }; };
    const a = await mk();
    assert.equal(await loader.maybeAutoInstall(a.ctx, { connection: { type: 'cellular' } }), 'postponed');
    assert.equal(await a.repo.packageInfo(), null);
    const b = await mk();
    assert.equal(await loader.maybeAutoInstall(b.ctx, { connection: { type: 'wifi' } }), 'started');
    assert.ok(document.querySelector('.pkg-banner'), 'Fortschrittsleiste sichtbar');
    await loader.startPackageDownload(b.ctx);
    assert.equal(document.querySelector('.pkg-banner'), null);
    assert.ok(b.repo.isSetLoaded('aaa'));
    assert.match(b.toasts.at(-1), /Alle Karten sind da/);
    assert.equal(await loader.maybeAutoInstall(b.ctx, {}), 'installed');
    assert.equal((await b.repo.packageInfo()).complete, true);
    // Abgebrochener Download wird beim nächsten Start fortgesetzt
    const c = await mk();
    const ctrl = new AbortController(); ctrl.abort();
    await c.repo.installPackage({ signal: ctrl.signal });
    assert.equal((await c.repo.packageInfo()).complete, false);
    assert.equal(await loader.maybeAutoInstall(c.ctx, { connection: { type: 'wifi' } }), 'resumed');
    await loader.startPackageDownload(c.ctx);
    assert.equal((await c.repo.packageInfo()).complete, true);
    assert.ok(c.repo.isSetLoaded('bbb'));
    const none = { repo: { packageInfo: async () => null, packageManifest: async () => null } };
    assert.equal(await loader.maybeAutoInstall(none, {}), 'unavailable');
    assert.ok(loader.downloadEstimateMB({ totalBytes: 40 * 1048576 }) === 10);
  });
});

// ============================================================================================
// 3.1: Standardländer, verbundene Sammlungen, Sammlungsliste
// ============================================================================================
describe('Standardländer', () => {
  test('Kern: Bereinigen, feste IDs, Einträge nur mit bekannter Identität', () => {
    assert.deepEqual(basics.sanitizeBasicCounts({ Forest: '12', Island: -3, Plains: 1e9, Hack: 5 }), { Forest: 12, Plains: basics.MAX_BASICS });
    assert.deepEqual(basics.sanitizeBasicIds({ Forest: 'id-00000000000005', Island: 'kaputt' }), { Forest: 'id-00000000000005' });
    assert.ok(sec.isUuid(basics.basicEntryId('Forest', 0)));
    assert.notEqual(basics.basicEntryId('Forest', 0), basics.basicEntryId('Forest', 1));
    const e = basics.basicEntries({ Forest: 3, Island: 2 }, { Forest: 'id-00000000000005' });
    assert.equal(e.length, 1, 'Insel ohne Identität wird (noch) nicht gezählt');
    assert.deepEqual([e[0].name, e[0].counts.nonfoil, e[0].set, e[0].basic], ['Forest', 3, 'basic', true]);
    assert.equal(basics.isBasicName('Snow-Covered Forest'), true);
    assert.equal(basics.isBasicType('Basic Snow Land — Forest'), true);
    assert.equal(basics.BASIC_LANDS.find((b) => b.key === 'Mountain').de, 'Gebirge');
  });

  test('mergeCollections addiert gleiche Drucke, verändert nichts', () => {
    const a = [{ id: uuid(1), identity: 'id-1', counts: { nonfoil: 1, foil: 0, etched: 0 } }];
    const b = [{ id: uuid(1), identity: 'id-1', counts: { nonfoil: 2, foil: 1, etched: 0 } }, { id: 'kaputt' }];
    const m = mergeCollections(a, b, null);
    assert.equal(m.count(uuid(1), 'nonfoil'), 3);
    assert.equal(m.count(uuid(1), 'foil'), 1);
    assert.equal(a[0].counts.nonfoil, 1, 'Original unverändert');
  });

  test('Anzahl eingeben/erhöhen; gilt in allen Sets; im Backup enthalten', async () => {
    const { repo } = await makeRepo();
    await repo.getSetPrints('aaa');
    await assert.rejects(repo.setBasic('Lightning Bolt', 3), RangeError);
    assert.equal(await repo.setBasic('Forest', 20), 20);
    assert.equal(repo.basicIds.Forest, slim(5).identity, 'Identität aus den Kartendaten ermittelt');
    assert.equal(await repo.setBasic('Forest', 21), 21);
    assert.equal(repo.collection.size, 0, 'eigene Druck-Sammlung bleibt unberührt');
    assert.equal(repo.view().ownsIdentity(slim(5).identity), true);
    assert.equal(repo.ownedCopies(slim(5).identity), 21);
    assert.equal(repo.completionOf('aaa').owned, 1, 'Wald im Set abgehakt');
    assert.equal(await repo.setBasic('Forest', -5), 0);
    assert.equal(repo.view().ownsIdentity(slim(5).identity), false);
    await repo.setBasic('Island', 7);
    const json = await repo.exportJson();
    const b = await makeRepo();
    await b.repo.importJson(json, 'merge');
    assert.equal(b.repo.basics.Island, 7);
    await b.repo.setBasic('Island', 9);
    await b.repo.importJson(json, 'merge');
    assert.equal(b.repo.basics.Island, 9, 'Zusammenführen: höhere Anzahl gewinnt');
    await b.repo.importJson(json, 'replace');
    assert.equal(b.repo.basics.Island, 7);
    await b.repo.wipeAll();
    assert.deepEqual(b.repo.basics, {});
  });
});

describe('Verbundene Sammlungen', () => {
  async function pair() {
    const tim = await makeRepo();
    const feli = await makeRepo();
    for (const r of [tim.repo, feli.repo]) { await r.getSetPrints('aaa'); await r.getSetPrints('bbb'); }
    await tim.repo.setProfileName('Tim');
    await feli.repo.setProfileName('  Feli\u0000 ');
    return { tim: tim.repo, feli: feli.repo };
  }

  test('Profil: feste ID, Name bereinigt', async () => {
    const { feli } = await pair();
    assert.equal(feli.profile.name, 'Feli');
    assert.ok(sec.isUuid(feli.profile.id));
    const again = await feli.getProfile();
    assert.equal(again.id, feli.profile.id);
  });

  test('Teilen und verbinden: gemeinsame Ansicht, Anzahlen addiert, eigene Sammlung unverändert', async () => {
    const { tim, feli } = await pair();
    const aaaT = await tim.getSetPrints('aaa');
    await tim.setCount(aaaT.find((p) => p.cn === '1'), 'nonfoil', 2);
    await feli.setCount((await feli.getSetPrints('aaa')).find((p) => p.cn === '1'), 'nonfoil', 1);
    await feli.setCount((await feli.getSetPrints('aaa')).find((p) => p.cn === '3'), 'foil', 1);
    await feli.setBasic('Forest', 10);
    const share = await feli.exportShare();
    const r = await tim.importShare(share);
    assert.deepEqual([r.ok, r.updated, r.profile.name, r.cards], [true, false, 'Feli', 2]);
    assert.equal(tim.collection.count(uuid(1), 'nonfoil'), 2, 'eigene Sammlung unverändert');
    assert.equal(tim.view().count(uuid(1), 'nonfoil'), 3, 'gemeinsam 3');
    assert.equal(tim.view().ownsIdentity(slim(4).identity), true, 'Gegenzauber von Feli');
    assert.equal(tim.view().ownsIdentity(slim(5).identity), true, 'Felis Wälder zählen');
    assert.equal(tim.completionOf('aaa').owned, 3);
    assert.equal(tim.ownedCopies(slim(1).identity), 3, 'Deckbau sieht gemeinsame Karten');
    assert.deepEqual(tim.linkedCountsFor(uuid(1)), [{ name: 'Feli', counts: { nonfoil: 1, foil: 0, etched: 0 } }]);
    assert.deepEqual(tim.linkedCopiesFor(slim(5).identity), [{ name: 'Feli', copies: 10 }]);
    // Ansicht abschaltbar
    await tim.updateSettings({ showLinked: false });
    assert.equal(tim.view().count(uuid(1), 'nonfoil'), 2);
    assert.equal(tim.completionOf('aaa').owned, 1);
    await tim.updateSettings({ showLinked: true });
    // Aktualisieren ersetzt statt doppelt zu zählen
    await feli.setCount((await feli.getSetPrints('aaa')).find((p) => p.cn === '1'), 'nonfoil', 4);
    const r2 = await tim.importShare(await feli.exportShare());
    assert.equal(r2.updated, true);
    assert.equal(tim.linked.length, 1);
    assert.equal(tim.view().count(uuid(1), 'nonfoil'), 6);
    // Bleibt nach Neustart erhalten
    const restarted = await new Repository({ storage: tim.storage, api: tim.api }).init();
    assert.equal(restarted.view().count(uuid(1), 'nonfoil'), 6);
    await tim.removeLinked(feli.profile.id);
    assert.equal(tim.view().count(uuid(1), 'nonfoil'), 2);
  });

  test('Sicherheit: eigene Datei, Sicherungsdatei, manipulierte Datei, Unsinn', async () => {
    const { tim, feli } = await pair();
    assert.match((await tim.importShare(await tim.exportShare())).errors[0], /eigene Sammlung/);
    assert.match((await tim.importShare(await feli.exportJson())).errors[0], /Sicherung/);
    const doc = JSON.parse(await feli.exportShare());
    doc.data.profile.name = 'Hacker';
    assert.match((await tim.importShare(JSON.stringify(doc))).errors[0], /Prüfsumme/);
    assert.equal((await parseShare('{kaputt')).ok, false);
    assert.equal((await parseShare(JSON.stringify({ app: 'andere' }))).ok, false);
    assert.equal((await parseShare('x'.repeat(config.LIMITS.maxImportBytes + 1))).ok, false);
    const evil = await buildShare({ profile: { id: 'nope', name: 'x' }, entries: [], basics: {} });
    assert.match((await parseShare(JSON.stringify(evil))).errors[0], /ID/);
    const weird = await buildShare({ profile: { id: uuid(77), name: '<img src=x onerror=alert(1)>'.repeat(3) }, entries: [{ id: 'x' }, { id: uuid(1), identity: 'id-1', counts: { nonfoil: 1e9 } }], basics: { Forest: 'viel' } });
    const pw = await parseShare(JSON.stringify(weird));
    assert.equal(pw.profile.name.length, 30);
    assert.equal(pw.entries.length, 1);
    assert.equal(pw.entries[0].counts.nonfoil, config.LIMITS.maxCountPerFinish);
    assert.deepEqual(pw.basics, {});
  });

  test('Sammlungsliste: Text (Varianten zusammengefasst, inkl. Standardländer) und CSV', async () => {
    const { tim, feli } = await pair();
    const a = await tim.getSetPrints('aaa');
    await tim.setCount(a.find((p) => p.cn === '1'), 'nonfoil', 2);
    await tim.setCount(a.find((p) => p.cn === '301'), 'foil', 1);
    await tim.setCount(a.find((p) => p.cn === '5'), 'nonfoil', 1);
    await tim.setBasic('Forest', 12);
    assert.equal(tim.exportCollectionList({ format: 'text' }), '1 Delver of Secrets\n12 Forest\n3 Lightning Bolt\n');
    const csv = tim.exportCollectionList({ format: 'csv' }).split('\n');
    assert.equal(csv[0], 'Count,Name,Edition,Collector Number,Foil');
    assert.ok(csv.includes('1,"Delver of Secrets",aaa,"5",'));
    assert.ok(csv.includes('2,"Lightning Bolt",aaa,"1",'));
    assert.ok(csv.includes('1,"Lightning Bolt",aaa,"301",foil'));
    assert.ok(csv.includes('12,"Forest",,,'));
    await feli.setCount((await feli.getSetPrints('bbb')).find((p) => p.cn === '13'), 'nonfoil', 2);
    await tim.importShare(await feli.exportShare());
    assert.equal(tim.exportCollectionList({ format: 'text', scope: 'own' }), '1 Delver of Secrets\n12 Forest\n3 Lightning Bolt\n');
    assert.equal(tim.exportCollectionList({ format: 'text', scope: 'all' }), '2 Counterspell\n1 Delver of Secrets\n12 Forest\n3 Lightning Bolt\n');
    const evil = await makeRepo();
    await evil.repo.setCount({ ...a[0], id: uuid(99), name: 'Quote "Name", with comma' }, 'nonfoil', 1);
    assert.match(evil.repo.exportCollectionList({ format: 'csv' }), /"Quote ""Name"", with comma"/);
  });
});

describe('Werte und Gesamtfortschritt', () => {
  test('Sammlungswert je Set und gesamt (Normal/Holo/Etched, ohne Preis, ohne freie Standardländer, inkl. Partner)', async () => {
    const { repo } = await makeRepo();
    await repo.refreshSets();
    const a = await repo.getSetPrints('aaa');
    const b = await repo.getSetPrints('bbb');
    await repo.setCount(a.find((p) => p.cn === '1'), 'nonfoil', 2);   // 2 × 0,50
    await repo.setCount(a.find((p) => p.cn === '301'), 'foil', 1);    // 1 × 12,00
    await repo.setCount(b.find((p) => p.cn === '11'), 'nonfoil', 1);  // 1 × 400
    await repo.setBasic('Forest', 30);                                 // kein Preis
    let v = await repo.collectionValue();
    assert.equal(v.total, 413);
    assert.equal(v.bySet.get('aaa'), 13);
    assert.equal(v.bySet.get('bbb'), 400);
    assert.equal(v.bySet.has('basic'), false);
    assert.equal(v.unpriced, 0);
    assert.equal(await repo.collectionValue(), v, 'zwischengespeichert');
    await repo.setCount(a.find((p) => p.cn === '1'), 'etched', 1);    // kein Etched-Preis → Foil-Preis 2,00
    v = await repo.collectionValue();
    assert.equal(v.total, 415);
    const rec = await repo.storage.get('cards', uuid(3));
    await repo.storage.put('cards', { ...rec, p: [] });
    await repo.setCount(a.find((p) => p.cn === '2'), 'nonfoil', 1);
    v = await repo.collectionValue();
    assert.equal(v.unpriced, 1, 'ohne Preis gezählt, aber nicht bewertet');
    const feli = await makeRepo();
    await feli.repo.getSetPrints('aaa');
    await feli.repo.setProfileName('Feli');
    await feli.repo.setCount((await feli.repo.getSetPrints('aaa')).find((p) => p.cn === '1'), 'nonfoil', 4);
    await repo.importShare(await feli.repo.exportShare());
    assert.equal((await repo.collectionValue()).bySet.get('aaa'), 17, 'gemeinsame Ansicht: 15 + 4 × 0,50');
  });

  test('Gesamtfortschritt über alle Magic-Karten der angezeigten Set-Typen', async () => {
    const { repo } = await makeRepo();
    await repo.refreshSets();
    const a = await repo.getSetPrints('aaa');
    await repo.getSetPrints('bbb');
    await repo.getSetPrints('tok');
    assert.deepEqual(await repo.overallProgress(), { owned: 0, total: 7, percent: 0 }, 'Token-Set ausgeblendet');
    await repo.setCount(a.find((p) => p.cn === '1'), 'nonfoil', 1);
    await repo.setBasic('Forest', 5);
    assert.deepEqual(await repo.overallProgress(), { owned: 2, total: 7, percent: 28.6 });
    await repo.updateSettings({ hiddenSetTypes: [] });
    assert.equal((await repo.overallProgress()).total, 8);
  });

  test('Standardländer gesamt = frei gezählte + Spezial-Art aus Sets', async () => {
    const { repo } = await makeRepo();
    const a = await repo.getSetPrints('aaa');
    await repo.setBasic('Forest', 10);
    await repo.setCount(a.find((p) => p.cn === '280'), 'foil', 3);
    const t = repo.basicTotals();
    assert.deepEqual(t.Forest, { generic: 10, prints: 3, total: 13 });
    assert.deepEqual(t.Island, { generic: 0, prints: 0, total: 0 });
    assert.equal(repo.ownedCopies(slim(5).identity), 13, 'Deckbau zählt beides');
  });
});

describe('Ausgaben', () => {
  test('parseEuro: deutsche und englische Schreibweise, Tausenderpunkte, Unsinn', () => {
    assert.equal(expenses.parseEuro('4,99'), 499);
    assert.equal(expenses.parseEuro('4.99 €'), 499);
    assert.equal(expenses.parseEuro('1.234,56'), 123456);
    assert.equal(expenses.parseEuro('12'), 1200);
    assert.equal(expenses.parseEuro(' 0,5 '), 50);
    assert.equal(expenses.parseEuro(7.5), 750);
    for (const bad of ['', 'abc', '-3', '1,999', '1e5', '200000', null]) assert.equal(expenses.parseEuro(bad), null, String(bad));
  });

  test('sanitizeExpense und summarizeExpenses', () => {
    assert.equal(expenses.sanitizeExpense({ id: 'kaputt', date: '2026-12-01', cents: 5 }), null);
    assert.equal(expenses.sanitizeExpense({ id: 'x-abcdef1', date: 'gestern', cents: 5 }), null);
    assert.equal(expenses.sanitizeExpense({ id: 'x-abcdef1', date: '2026-12-01', cents: 4.5 }), null, 'nur ganze Cent');
    const e = expenses.sanitizeExpense({ id: 'x-abcdef1', date: '2026-12-01', cents: 499, category: 'hack', qty: 5000, set: '../x', note: 'Laden\u0000 <b>' + 'x'.repeat(200) });
    assert.deepEqual([e.category, e.qty, e.set, e.note.length], ['other', 999, null, 80]);
    const sum = expenses.summarizeExpenses([
      { date: '2026-11-03', cents: 1000, category: 'booster', qty: 2, set: 'aaa' },
      { date: '2026-12-01', cents: 499, category: 'single', qty: 1, set: null },
      { date: '2026-12-02', cents: 500, category: 'booster', qty: 1, set: 'aaa' },
    ]);
    assert.deepEqual([sum.total, sum.count, sum.boosters], [1999, 3, 3]);
    assert.deepEqual(sum.byMonth, { '2026-11': 1000, '2026-12': 999 });
    assert.deepEqual(sum.byCategory, { booster: 1500, single: 499 });
    assert.deepEqual(sum.bySet, { aaa: 1500 });
  });

  test('Repository: speichern, auflisten, letzter Boosterpreis, löschen, Backup, Migration', async () => {
    const { repo, tick } = await makeRepo();
    await assert.rejects(repo.saveExpense({ id: 'x', date: '2026-12-01', cents: 1 }), /Ungültige Ausgabe/);
    await repo.saveExpense({ id: 'x-one12345', date: '2026-11-30', cents: 450, category: 'booster', qty: 1, set: 'aaa' });
    tick(1000);
    await repo.saveExpense({ id: 'x-two12345', date: '2026-12-01', cents: 2000, category: 'booster', qty: 4, set: 'aaa' });
    tick(1000);
    await repo.saveExpense({ id: 'x-thr12345', date: '2026-12-01', cents: 999, category: 'single', note: 'Blitzschlag' });
    assert.deepEqual((await repo.listExpenses()).map((e) => e.id), ['x-thr12345', 'x-two12345', 'x-one12345']);
    assert.equal(await repo.lastBoosterPrice('aaa'), 500, 'pro Booster');
    assert.equal(await repo.lastBoosterPrice('bbb'), null);
    assert.equal((await repo.expenseSummary()).total, 3449);
    const json = await repo.exportJson();
    assert.equal(JSON.parse(json).data.expenses.length, 3);
    const b = await makeRepo();
    await b.repo.importJson(json);
    assert.equal((await b.repo.listExpenses()).length, 3);
    await b.repo.deleteExpense('x-one12345');
    assert.equal((await b.repo.expenseSummary()).total, 2999);
    await b.repo.importJson(json, 'replace');
    assert.equal((await b.repo.listExpenses()).length, 3);
    await b.repo.wipeAll();
    assert.equal((await b.repo.listExpenses()).length, 0);
    const v2 = { app: 'mtg-sammlung', schema: 2, data: { entries: [], packs: [], settings: {}, decks: [] } };
    v2.checksum = await sec.sha256Hex(JSON.stringify(v2.data));
    const res = await parseImport(JSON.stringify(v2));
    assert.equal(res.ok, true);
    assert.deepEqual(res.data.expenses, []);
  });
});

describe('Farben je Set', () => {
  test('colorBreakdown zählt jede Karte einmal je Farbkategorie, nur vorhandene Farben', () => {
    const groups = [
      { identity: 'a', colors: ['W'], typeLine: 'Creature' }, { identity: 'b', colors: ['W'], typeLine: 'Instant' },
      { identity: 'c', colors: ['U', 'R'], typeLine: 'Sorcery' }, { identity: 'd', colors: [], typeLine: 'Artifact' },
      { identity: 'e', colors: [], typeLine: 'Land' }, { identity: 'f', colors: ['X'], typeLine: 'Kaputt' },
    ];
    const coll = { ownsIdentity: (id) => ['a', 'c', 'e'].includes(id) };
    const r = colorBreakdown(groups, coll);
    assert.deepEqual(r.map((v) => `${v.key}${v.owned}/${v.total}`), ['W1/2', 'M1/1', 'C0/2', 'L1/1']);
    assert.equal(r[0].label, 'Weiß');
  });
});

describe('Gemeinsame Live-Sammlung: Kern', () => {
  test('Raum-Code: 16 Zeichen aus eindeutigem Alphabet, Formatierung, Normalisierung', () => {
    const seen = new Set();
    for (let i = 0; i < 200; i++) {
      const c = syncCore.newRoomCode();
      assert.match(c, /^[A-HJ-NP-Z2-9]{16}$/);
      seen.add(c);
    }
    assert.equal(seen.size, 200);
    assert.equal(syncCore.formatRoomCode('ABCDEFGHJKMNPQRS'), 'ABCD-EFGH-JKMN-PQRS');
    assert.equal(syncCore.normalizeRoomCode(' abcd efgh-jkmn pqrs '), 'ABCDEFGHJKMNPQRS');
    for (const bad of ['ABCD', 'ABCDEFGHJKMNPQR0', 'ABCDEFGHJKMNPQRSX', null, 42, 'x'.repeat(100)]) assert.equal(syncCore.normalizeRoomCode(bad), null, String(bad));
    const link = syncCore.inviteLink('https://timgohricke-cpu.github.io/mtg-sammlung/?x=1#/sets', 'ABCDEFGHJKMNPQRS');
    assert.equal(link, 'https://timgohricke-cpu.github.io/mtg-sammlung/#/verbinden/ABCD-EFGH-JKMN-PQRS', 'Code nur hinter #');
    const srv = { url: 'https://abcdefghijklmnopqrst.supabase.co', key: 'sb_publishable_abcdefghijklmnopqrstuvwxyz' };
    const full = syncCore.inviteLink('https://x.github.io/app/', 'ABCDEFGHJKMNPQRS', srv);
    assert.equal(full, 'https://x.github.io/app/#/verbinden/ABCD-EFGH-JKMN-PQRS/abcdefghijklmnopqrst/sb_publishable_abcdefghijklmnopqrstuvwxyz');
    assert.deepEqual(syncCore.serverFromInvite('abcdefghijklmnopqrst', srv.key), srv);
    assert.equal(syncCore.serverFromInvite('abcdefghijklmnopqrst', 'sb_secret_abcdefghijklmnopqrstuvwxyz'), null);
    assert.equal(syncCore.serverFromInvite(null, null), null);
  });

  test('Server-Konfiguration: nur Supabase per HTTPS und nie geheime Schlüssel', () => {
    const key = 'sb_publishable_abcdefghijklmnopqrstuvwxyz';
    assert.deepEqual(syncCore.validServerConfig({ url: 'https://abcdefghijklmnopqrst.supabase.co/', key }), { url: 'https://abcdefghijklmnopqrst.supabase.co', key });
    assert.equal(syncCore.validServerConfig({ url: 'http://abcdefghijklmnopqrst.supabase.co', key }), null, 'kein HTTP');
    assert.equal(syncCore.validServerConfig({ url: 'https://evil.com/abcdefghijklmnopqrst.supabase.co', key }), null);
    assert.equal(syncCore.validServerConfig({ url: 'https://abcdefghijklmnopqrst.supabase.co.evil.com', key }), null);
    assert.equal(syncCore.validServerConfig({ url: 'https://abcdefghijklmnopqrst.supabase.co', key: 'sb_secret_abcdefghijklmnopqrstuvwxyz' }), null, 'geheimer Schlüssel');
    const jwt = (role) => ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ role })).toString('base64url'), 'signaturesignaturesig'].join('.');
    assert.equal(syncCore.validServerConfig({ url: 'https://abcdefghijklmnopqrst.supabase.co', key: jwt('service_role') }), null, 'service_role');
    assert.ok(syncCore.validServerConfig({ url: 'https://abcdefghijklmnopqrst.supabase.co', key: jwt('anon') }));
    assert.equal(syncCore.validServerConfig({ url: 'https://abcdefghijklmnopqrst.supabase.co', key: 'a"b<script>' + 'x'.repeat(30) }), null);
    assert.equal(syncCore.validServerConfig(null), null);
  });

  test('Outbox: fasst zusammen, sendet Blöcke mit Vorgangs-ID, übersteht Neustart', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const ob = new syncCore.Outbox();
    ob.add(id, { nonfoil: 1 }, { identity: 'x', name: 'A', set: 'aaa' });
    ob.add(id, { nonfoil: 1, foil: 2 });
    ob.add('basic:Plains', { nonfoil: 5 });
    ob.add('basic:Nope', { nonfoil: 5 });
    ob.add('kaputt', { nonfoil: 1 });
    assert.equal(ob.size, 2);
    ob.add('basic:Plains', { nonfoil: -5 });
    assert.equal(ob.size, 1, '+5 und -5 heben sich auf');
    const batch = ob.take(() => '22222222-2222-4222-8222-222222222222');
    assert.deepEqual([batch.items[0].nonfoil, batch.items[0].foil, batch.items[0].meta.name], [2, 2, 'A']);
    ob.add(id, { nonfoil: -1 });
    assert.deepEqual(ob.outstanding(id), { nonfoil: 1, foil: 2, etched: 0 }, 'unterwegs + wartend');
    assert.deepEqual(ob.outstanding(id, { op: batch.op }), { nonfoil: -1, foil: 0, etched: 0 }, 'Server hat den Block schon');
    const again = new syncCore.Outbox(JSON.parse(JSON.stringify(ob)));
    assert.equal(again.take(() => 'neu').op, batch.op, 'nach Neustart wird derselbe Block erneut gesendet');
    again.confirm(batch.op);
    assert.equal(again.take(() => '33333333-3333-4333-8333-333333333333').items[0].nonfoil, -1);
  });

  test('Server-Zeilen werden geprüft (kein Schadcode in Bildern, Grenzen)', () => {
    assert.equal(syncCore.validRow({ id: '../etc', nonfoil: 1 }), null);
    const r = syncCore.validRow({ id: '11111111-1111-4111-8111-111111111111', nonfoil: 1e9, foil: -3, meta: { identity: 'x', img: 'javascript:alert(1)' }, rev: 3 });
    assert.deepEqual(r.counts, { nonfoil: 9999, foil: 0, etched: 0 });
    const e = syncCore.buildEntry(r.id, r.counts, r.meta);
    assert.equal(e.img, null);
    assert.equal(syncCore.buildEntry(r.id, { nonfoil: 0, foil: 0, etched: 0 }, r.meta), null, 'leer = entfernen');
    assert.match(syncErrorMessage({ message: 'Anonymous sign-ins are disabled' }), /anonyme Anmeldung/);
    assert.match(syncErrorMessage({ code: 'P0002', message: 'room not found' }), /keine gemeinsame Sammlung/);
    assert.match(syncErrorMessage({ code: 'PGRST202', message: 'x' }), /setup\.sql/);
  });

  test('Supabase-Anbindung: ruft die richtigen Funktionen auf und meldet sich anonym an', async () => {
    const log = [];
    let session = null;
    const fakeClient = {
      auth: {
        getSession: async () => ({ data: { session } }),
        signInAnonymously: async () => { session = { access_token: 'tok' }; log.push('anon'); return { data: { session }, error: null }; },
      },
      realtime: { setAuth: async (t) => log.push('auth:' + t) },
      rpc: async (fn, args) => { log.push(fn + ':' + Object.keys(args).join(',')); return fn === 'mtg_push' ? { data: [], error: null } : { data: { id: 'r' }, error: null }; },
      from: () => { const q = { select: () => q, eq: () => q, order: () => q, range: async (a) => ({ data: a === 0 ? new Array(1000).fill({ id: 'x' }) : [{ id: 'y' }], error: null }) }; return q; },
      channel: (name) => { log.push('channel:' + name); const ch = { on: (ev, f) => { log.push('on:' + f.filter); return ch; }, subscribe: (cb) => { cb('SUBSCRIBED'); return ch; } }; return ch; },
      removeChannel: async () => log.push('removed'),
    };
    await assert.rejects(createSupabaseTransport({ url: 'https://evil.com', key: 'x' }), /Ungültige/);
    let opts;
    const t = await createSupabaseTransport({ url: 'https://abcdefghijklmnopqrst.supabase.co', key: 'sb_publishable_abcdefghijklmnopqrstuvwxyz' },
      { load: async () => ({ createClient: (u, k, o) => { opts = o; return fakeClient; } }) });
    assert.equal(opts.auth.persistSession, true);
    await t.ensureSession();
    await t.ensureSession();
    assert.equal(log.filter((x) => x === 'anon').length, 1, 'nur einmal anonym anmelden');
    await t.createRoom('C', 'N', 'L'); await t.joinRoom('C', 'L'); await t.push('r', 'op', []); await t.leaveRoom('r');
    assert.equal((await t.pull('r')).length, 1001, 'seitenweise laden');
    let st = null;
    const off = t.subscribe('rid', () => {}, (s) => { st = s; });
    off();
    assert.equal(st, 'live');
    assert.ok(log.includes('mtg_create_room:p_code,p_name,p_label'));
    assert.ok(log.includes('mtg_push:p_room,p_op,p_items'));
    assert.ok(log.includes('on:room=eq.rid'));
    fakeClient.rpc = async () => ({ data: null, error: { code: 'P0002', message: 'room not found' } });
    await assert.rejects(t.joinRoom('C', 'L'), /keine gemeinsame Sammlung/);
  });

  test('setup.sql: Row Level Security, nur Funktionen schreiben, Realtime an', async () => {
    const { readFile } = await import('node:fs/promises');
    const sql = await readFile(new URL('../supabase/setup.sql', import.meta.url), 'utf8');
    for (const t of ['rooms', 'room_members', 'shared_cards', 'room_ops']) assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security`));
    assert.match(sql, /revoke all on public\.rooms, public\.room_members, public\.shared_cards, public\.room_ops from anon, authenticated/);
    assert.doesNotMatch(sql, /grant (insert|update|delete)/i);
    assert.equal((sql.match(/security definer set search_path = ''/g) || []).length, 5);
    assert.match(sql, /alter publication supabase_realtime add table public\.shared_cards/);
    assert.match(sql, /code_hash/);
  });
});

describe('Gemeinsame Live-Sammlung: zwei Handys', () => {
  const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
  const SERVER = { url: 'https://abcdefghijklmnopqrst.supabase.co', key: 'sb_publishable_abcdefghijklmnopqrstuvwxyz' };
  async function phone(server, name, storage = null) {
    const { repo } = await makeRepo();
    if (storage) { repo.storage = storage; await repo.init(); }
    await repo.refreshSets();
    await repo.setProfileName(name);
    const t = server.transport(name);
    const sync = await new SyncService({ repo, win: null, transportFactory: async () => t, defaultServer: SERVER }).init();
    const prints = await repo.getSetPrints('aaa');
    const p = (cn) => prints.find((x) => x.cn === cn);
    return { repo, sync, t, p };
  }
  const count = (repo, print, f = 'nonfoil') => repo.collection.count(print.id, f);

  test('Erstellen, beitreten (dazuzählen), live in beide Richtungen, Standardländer', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'Tim');
    const B = await phone(server, 'Feli');
    await A.repo.setCount(A.p('1'), 'nonfoil', 2);
    await A.repo.setBasic('Forest', 10);
    await B.repo.setCount(B.p('1'), 'nonfoil', 1);
    await B.repo.setCount(B.p('301'), 'foil', 1);
    await B.repo.setBasic('Forest', 5);
    assert.equal(A.sync.state().status, 'off');
    const room = await A.sync.create('Tim & Feli');
    assert.equal(room.name, 'Tim & Feli');
    assert.equal(A.sync.state().status, 'live');
    await settle();
    assert.equal(A.sync.outbox.size, 0, 'eigene Karten hochgeladen');
    await B.sync.join(syncCore.formatRoomCode(room.code).toLowerCase(), { mode: 'add' });
    await settle();
    for (const X of [A, B]) {
      assert.equal(count(X.repo, X.p('1')), 3, 'zusammengezählt');
      assert.equal(count(X.repo, X.p('301'), 'foil'), 1);
      assert.equal(X.repo.basics.Forest, 15);
    }
    // live: A trägt ein → B sieht es
    await A.repo.addCopy(A.p('301'), 'foil', 1);
    await settle(300);
    assert.equal(count(B.repo, B.p('301'), 'foil'), 2);
    // B entfernt → A sieht es, Karte verschwindet ganz
    await B.repo.setCount(B.p('301'), 'foil', 0);
    await settle(300);
    assert.equal(A.repo.collection.get(A.p('301').id), null);
    await B.repo.setBasic('Forest', 14);
    await settle(300);
    assert.equal(A.repo.basics.Forest, 14);
    assert.equal(A.repo.view().ownsIdentity(A.p('1').identity), true);
    // Neu geladener Stand (z. B. App neu geöffnet) bleibt gleich
    const rows = await A.t.pull(room.id);
    assert.equal(rows.find((r) => r.id === 'basic:Forest').nonfoil, 14);
  });

  test('Gleichzeitig +1 auf dieselbe Karte geht nicht verloren; doppelt gesendet zählt einmal', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'Tim');
    const B = await phone(server, 'Feli');
    const room = await A.sync.create('X');
    await B.sync.join(room.code, { mode: 'add' });
    await Promise.all([A.repo.addCopy(A.p('1'), 'nonfoil', 1), B.repo.addCopy(B.p('1'), 'nonfoil', 1)]);
    await settle(400);
    assert.equal(count(A.repo, A.p('1')), 2);
    assert.equal(count(B.repo, B.p('1')), 2);
    // Antwort geht verloren, nachdem der Server schon gezählt hat → erneutes Senden mit gleicher ID
    A.t.failAfterPush = true;
    await A.repo.addCopy(A.p('1'), 'nonfoil', 1);
    await settle(400);
    assert.equal(A.sync.state().status, 'offline');
    await A.sync.connect();
    await settle(300);
    assert.equal(server.rooms.get(room.id).rows.get(A.p('1').id).nonfoil, 3, 'nicht doppelt gezählt');
    assert.equal(count(A.repo, A.p('1')), 3);
    assert.equal(count(B.repo, B.p('1')), 3);
  });

  test('Offline weiterarbeiten: Änderungen warten und werden beim Wiederverbinden zusammengeführt', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'Tim');
    const B = await phone(server, 'Feli');
    const room = await A.sync.create('X');
    await B.sync.join(room.code);
    B.t.drop();
    await settle();
    assert.equal(B.sync.state().status, 'offline');
    await B.repo.setCount(B.p('2'), 'nonfoil', 2);
    await B.repo.setBasic('Island', 3);
    assert.equal(count(B.repo, B.p('2')), 2, 'lokal sofort sichtbar');
    assert.equal(B.sync.state().pending, 2);
    await A.repo.setCount(A.p('1'), 'nonfoil', 1);
    await settle(300);
    assert.equal(count(B.repo, B.p('1')), 0, 'offline nichts empfangen');
    B.t.online = true;
    await B.sync.connect();
    await settle(300);
    assert.equal(B.sync.state().pending, 0);
    for (const X of [A, B]) {
      assert.equal(count(X.repo, X.p('1')), 1);
      assert.equal(count(X.repo, X.p('2')), 2);
      assert.equal(X.repo.basics.Island, 3);
    }
  });

  test('Warteschlange übersteht App-Neustart; veraltete Meldungen werden ignoriert', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'Tim');
    const room = await A.sync.create('X');
    A.t.drop();
    await A.repo.setCount(A.p('2'), 'foil', 1);
    // Neustart mit demselben Speicher
    const repo2 = new Repository({ storage: A.repo.storage, api: A.repo.api, now: () => Date.now() });
    await repo2.init();
    A.t.online = true;
    const sync2 = await new SyncService({ repo: repo2, win: null, transportFactory: async () => A.t, defaultServer: SERVER }).init();
    assert.equal(sync2.room.id, room.id);
    await sync2.connect();
    await settle(300);
    assert.equal(server.rooms.get(room.id).rows.get(A.p('2').id).foil, 1);
    await sync2._ingest([{ id: A.p('2').id, nonfoil: 0, foil: 7, etched: 0, rev: 0, meta: null }]);
    assert.equal(repo2.collection.count(A.p('2').id, 'foil'), 1, 'alte rev zählt nicht');
  });

  test('Beitreten ohne Übernahme sichert die eigene Sammlung; Verlassen behält die Karten; falscher Code', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'Tim');
    const B = await phone(server, 'Feli');
    await A.repo.setCount(A.p('1'), 'nonfoil', 1);
    await B.repo.setCount(B.p('2'), 'nonfoil', 4);
    const room = await A.sync.create('X');
    await assert.rejects(B.sync.join('ABCD'), /16 Zeichen/);
    await assert.rejects(B.sync.join('ABCD-EFGH-JKMN-PQRS'), /keine gemeinsame Sammlung/);
    assert.equal(B.sync.active, false);
    await B.sync.join(room.code, { mode: 'replace' });
    await settle();
    assert.equal(count(B.repo, B.p('2')), 0, 'eigene nicht übernommen');
    assert.equal(count(B.repo, B.p('1')), 1);
    assert.equal(server.rooms.get(room.id).rows.has(B.p('2').id), false);
    await assert.rejects(B.sync.create('Y'), /schon in einer/);
    await assert.rejects(B.sync.restoreBackup(), /verlassen/);
    await B.sync.leave();
    assert.equal(B.sync.state().status, 'off');
    assert.equal(count(B.repo, B.p('1')), 1, 'Karten bleiben auf dem Handy');
    await B.repo.addCopy(B.p('1'), 'nonfoil', 1);
    await settle(300);
    assert.equal(count(A.repo, A.p('1')), 1, 'nach dem Verlassen nicht mehr geteilt');
    assert.deepEqual(await B.sync.backupInfo(), { entries: 1, at: (await B.sync.backupInfo()).at });
    assert.equal(await B.sync.restoreBackup(), true);
    assert.equal(count(B.repo, B.p('2')), 4);
    assert.equal(count(B.repo, B.p('1')), 0);
    assert.equal(server.rooms.get(room.id).members.size, 1);
    await A.sync.leave();
    assert.equal(server.rooms.size, 0, 'Letzter macht das Licht aus');
  });

  test('Import einer Sicherung und „Alles löschen“ während verbunden', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'Tim');
    const B = await phone(server, 'Feli');
    const room = await A.sync.create('X');
    await B.sync.join(room.code);
    const other = await makeRepo();
    await other.repo.refreshSets();
    const op = (await other.repo.getSetPrints('aaa')).find((x) => x.cn === '3');
    await other.repo.setCount(op, 'nonfoil', 2);
    await other.repo.setBasic('Swamp', 4);
    await A.repo.importJson(await other.repo.exportJson());
    await settle(400);
    assert.equal(count(B.repo, B.p('3')), 2, 'importierte Karten werden geteilt');
    // Vom Server abgelehnte Daten blockieren die Warteschlange nicht
    const realPush = A.t.push;
    A.t.push = async () => { const e = new Error('violates check constraint'); e.code = '23514'; throw e; };
    await A.repo.addCopy(A.p('3'), 'nonfoil', 1);
    await settle(400);
    A.t.push = realPush;
    assert.equal(A.sync.outbox.size, 0, 'abgelehnter Block verworfen');
    assert.equal(count(A.repo, A.p('3')), 2, 'Server-Stand wiederhergestellt');
    await A.repo.addCopy(A.p('3'), 'nonfoil', 1);
    await settle(400);
    assert.equal(count(B.repo, B.p('3')), 3, 'danach geht es normal weiter');
    assert.equal(B.repo.basics.Swamp, 4);
    await B.repo.wipeAll();
    assert.equal(B.sync.active, false, 'Löschen trennt zuerst');
    await settle(100);
    assert.equal(count(A.repo, A.p('3')), 3, 'die gemeinsame Sammlung bleibt');
  });
});

describe('Oberfläche: Gemeinsame Sammlung', () => {
  let dom;
  const wait = (ms = 50) => new Promise((r) => setTimeout(r, ms));
  before(() => {
    dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { url: 'https://localhost/mtg/#/settings', virtualConsole: new VirtualConsole(), pretendToBeVisual: true });
    for (const k of ['window', 'document', 'Node', 'HTMLElement', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle']) globalThis[k] = k === 'window' ? dom.window : dom.window[k];
    dom.window.scrollTo = () => {};
  });

  test('Server eintragen, erstellen, einladen, per Link beitreten, Status in den Sets, verlassen', async () => {
    const server = new FakeSyncServer();
    const { repo } = await makeRepo();
    await repo.refreshSets();
    const t = server.transport('A');
    const sync = await new SyncService({ repo, win: null, transportFactory: async () => t, defaultServer: { url: '', key: '' } }).init();
    const app = await import('../src/ui/app.js');
    const root = document.getElementById('app');
    app.createApp({ root, repo, sync, win: dom.window, installer: { available: false, installed: true, isAndroid: false, onChange() {} } });
    await wait(80);
    const sec = root.querySelector('.sync-section');
    assert.match(sec.textContent, /Zuerst einmalig den Server/);
    sec.querySelector('input[aria-label="Supabase Projekt-URL"]').value = 'http://böse.de';
    sec.querySelector('input[aria-label="Supabase anon/publishable Schlüssel"]').value = 'sb_publishable_abcdefghijklmnopqrstuvwxyz';
    [...sec.querySelectorAll('button')].find((b) => b.textContent === 'Server speichern').click();
    await wait(40);
    assert.equal(sync.hasServer, false, 'ungültige URL abgelehnt');
    sec.querySelector('input[aria-label="Supabase Projekt-URL"]').value = 'https://abcdefghijklmnopqrst.supabase.co';
    [...sec.querySelectorAll('button')].find((b) => b.textContent === 'Server speichern').click();
    await wait(60);
    assert.equal(sync.hasServer, true);
    // Name fehlt → Hinweis
    [...sec.querySelectorAll('button')].find((b) => /erstellen/.test(b.textContent)).click();
    await wait(40);
    assert.equal(sync.active, false);
    const nameInput = sec.querySelector('input[aria-label="Dein Name (für die anderen sichtbar)"]');
    nameInput.value = 'Tim';
    [...sec.querySelectorAll('button')].find((b) => /erstellen/.test(b.textContent)).click();
    await wait(40);
    const dlg = document.querySelector('.panel-dialog');
    assert.equal(dlg.querySelector('input').value, 'Tims Sammlung');
    [...dlg.querySelectorAll('button')].find((b) => b.textContent === 'Erstellen').click();
    await wait(120);
    assert.equal(sync.active, true);
    const inv = document.querySelector('.panel-dialog');
    assert.equal(inv.querySelector('.room-code').textContent, syncCore.formatRoomCode(sync.room.code));
    [...inv.querySelectorAll('button')].find((b) => b.textContent === 'Schließen').click();
    await wait(40);
    assert.match(root.querySelector('.sync-section .sync-status').textContent, /Live verbunden/);
    // Sets-Übersicht zeigt den Status
    dom.window.location.hash = '#/sets';
    await wait(120);
    assert.match(root.querySelector('.sync-pill').textContent, /Tims Sammlung.*Live/);

    // Zweites Handy öffnet den Einladungslink
    const dom2 = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { url: syncCore.inviteLink('https://localhost/mtg/', sync.room.code, sync.serverConfig()), virtualConsole: new VirtualConsole(), pretendToBeVisual: true });
    for (const k of ['window', 'document', 'Node', 'HTMLElement', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle']) globalThis[k] = k === 'window' ? dom2.window : dom2.window[k];
    dom2.window.scrollTo = () => {};
    const b = await makeRepo();
    await b.repo.refreshSets();
    const bp = (await b.repo.getSetPrints('aaa')).find((x) => x.cn === '2');
    await b.repo.setCount(bp, 'nonfoil', 1);
    const sync2 = await new SyncService({ repo: b.repo, win: null, transportFactory: async () => server.transport('B'), defaultServer: { url: '', key: '' } }).init();
    assert.equal(sync2.hasServer, false, 'Feli hat nichts eingerichtet');
    const root2 = dom2.window.document.getElementById('app');
    app.createApp({ root: root2, repo: b.repo, sync: sync2, win: dom2.window, installer: { available: false, installed: true, isAndroid: false, onChange() {} } });
    await wait(120);
    assert.equal(dom2.window.location.hash, '#/settings');
    assert.equal(sync2.hasServer, true, 'Server kam mit dem Einladungslink');
    const jd = dom2.window.document.querySelector('.panel-dialog');
    assert.equal(jd.querySelector('input[aria-label="Code"]').value, syncCore.formatRoomCode(sync.room.code));
    assert.match(jd.textContent, /Deine 1 bisherigen Einträge/);
    assert.doesNotMatch(jd.textContent, /null|undefined/);
    [...jd.querySelectorAll('button')].find((x) => x.textContent === 'Beitreten').click();
    await wait(60);
    assert.match(jd.querySelector('.error').textContent, /Namen/);
    jd.querySelector('input[aria-label="Dein Name"]').value = 'Feli';
    [...jd.querySelectorAll('button')].find((x) => x.textContent === 'Beitreten').click();
    await wait(200);
    assert.equal(sync2.active, true);
    assert.equal(sync2.room.members, 2);
    assert.equal(repo.collection.count(bp.id, 'nonfoil'), 1, 'Feli\'s Karte ist live bei Tim');
    assert.match(root2.querySelector('.sync-section').textContent, /2 Geräte verbunden/);
    // Verlassen
    [...root2.querySelectorAll('.sync-section button')].find((x) => x.textContent === 'Verlassen').click();
    await wait(30);
    dom2.window.document.querySelector('.panel-dialog .btn-danger').click();
    await wait(120);
    assert.equal(sync2.active, false);
    assert.match(root2.querySelector('.sync-section').textContent, /erstellen/);
    assert.doesNotMatch(root2.textContent + root.textContent, /undefined|NaN|\[object/);
    for (const k of ['window', 'document', 'Node', 'HTMLElement', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle']) globalThis[k] = k === 'window' ? dom.window : dom.window[k];
  });
});

const SERVER_UI = { url: 'https://abcdefghijklmnopqrst.supabase.co', key: 'sb_publishable_abcdefghijklmnopqrstuvwxyz' };

describe('Oberfläche: Ausgaben', () => {
  let dom;
  const wait = (ms = 50) => new Promise((r) => setTimeout(r, ms));
  before(() => {
    dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { url: 'https://localhost/#/sets', virtualConsole: new VirtualConsole(), pretendToBeVisual: true });
    for (const k of ['window', 'document', 'Node', 'HTMLElement', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle']) globalThis[k] = k === 'window' ? dom.window : dom.window[k];
    dom.window.scrollTo = () => {};
  });

  test('Booster mit Preis, Kauf aus dem Kartenblatt, Ausgaben-Seite mit Summe, Bilanz, Bearbeiten, Löschen', async () => {
    const { repo } = await makeRepo();
    await repo.refreshSets();
    const a = await repo.getSetPrints('aaa');
    await repo.setCount(a.find((p) => p.cn === '301'), 'foil', 1); // Wert 12,00 €
    const app = await import('../src/ui/app.js');
    const root = document.getElementById('app');
    app.createApp({ root, repo, win: dom.window, installer: { available: false, installed: true, isAndroid: false, onChange() {} } });
    await wait(100);
    assert.match(root.querySelector('.overview-spent').textContent, /Ausgegeben: 0,00\s€/);
    // Booster öffnen mit Preis
    dom.window.location.hash = '#/pack';
    await wait(100);
    const select = root.querySelector('select');
    select.value = 'aaa'; select.dispatchEvent(new Event('change'));
    await wait(80);
    const input = root.querySelector('input[type=search]');
    input.value = '3'; input.dispatchEvent(new Event('input'));
    root.querySelector('.result').click();
    await wait(40);
    const price = root.querySelector('input[aria-label="Preis dieses Boosters in Euro"]');
    price.value = 'abc';
    [...root.querySelectorAll('button')].find((b) => b.textContent === 'Booster fertig').click();
    await wait(40);
    assert.equal((await repo.listExpenses()).length, 0, 'ungültiger Preis wird nicht gespeichert');
    price.value = '4,49';
    [...root.querySelectorAll('button')].find((b) => b.textContent === 'Booster fertig').click();
    await wait(60);
    let list = await repo.listExpenses();
    assert.deepEqual([list[0].cents, list[0].category, list[0].set], [449, 'booster', 'aaa']);
    // Neuer Booster: Preis vorausgefüllt
    select.value = 'bbb'; select.dispatchEvent(new Event('change'));
    await wait(40);
    select.value = 'aaa'; select.dispatchEvent(new Event('change'));
    await wait(60);
    assert.equal(root.querySelector('input[aria-label="Preis dieses Boosters in Euro"]').value, '4,49');
    // Kauf aus dem Kartenblatt
    dom.window.location.hash = '#/set/aaa';
    await wait(120);
    root.querySelector('.tile[aria-label^="Blitzschlag"]').click();
    await wait(60);
    [...document.querySelectorAll('.panel-sheet button')].find((b) => /Kauf eintragen/.test(b.textContent)).click();
    await wait(30);
    const dlg = document.querySelector('.panel-dialog');
    assert.equal(dlg.querySelector('select[aria-label="Art"]').value, 'single');
    assert.equal(dlg.querySelector('input[aria-label="Notiz"]').value, 'Blitzschlag');
    dlg.querySelector('input[aria-label="Betrag in Euro"]').value = '7,50';
    [...dlg.querySelectorAll('button')].find((b) => b.textContent === 'Eintragen').click();
    await wait(60);
    list = await repo.listExpenses();
    assert.equal(list.length, 2);
    document.querySelector('.panel-sheet [aria-label="Schließen"]').click();
    // Ausgaben-Seite
    dom.window.location.hash = '#/ausgaben';
    await wait(120);
    const top = root.querySelector('.overview');
    assert.match(top.textContent, /Insgesamt ausgegeben11,99\s€/);
    assert.match(top.textContent, /1 Booster/);
    assert.match(top.textContent, /Sammlungswert: 15,00\s€ · \+3,01\s€ mehr wert als ausgegeben/);
    assert.match(root.querySelector('.card-section').textContent, /Einzelkarte/);
    assert.equal(root.querySelectorAll('.expense-row').length, 2);
    // Neue Ausgabe über den Knopf oben rechts
    root.querySelector('.app-header .btn-primary').click();
    await wait(30);
    const d2 = document.querySelector('.panel-dialog');
    d2.querySelector('input[aria-label="Betrag in Euro"]').value = '';
    [...d2.querySelectorAll('button')].find((b) => b.textContent === 'Eintragen').click();
    await wait(20);
    assert.match(d2.querySelector('.error').textContent, /gültigen Betrag/);
    d2.querySelector('input[aria-label="Betrag in Euro"]').value = '100';
    d2.querySelector('select[aria-label="Art"]').value = 'display';
    [...d2.querySelectorAll('button')].find((b) => b.textContent === 'Eintragen').click();
    await wait(80);
    assert.match(root.querySelector('.overview').textContent, /111,99\s€/);
    assert.match(root.querySelector('.overview').textContent, /weniger wert als ausgegeben/);
    // Bearbeiten
    root.querySelector('.expense-row [aria-label="Bearbeiten"]').click();
    await wait(30);
    const d3 = document.querySelector('.panel-dialog');
    assert.match(d3.querySelector('.dialog-title').textContent, /bearbeiten/);
    d3.querySelector('input[aria-label="Betrag in Euro"]').value = '90';
    [...d3.querySelectorAll('button')].find((b) => b.textContent === 'Speichern').click();
    await wait(80);
    assert.equal((await repo.listExpenses()).length, 3, 'bearbeitet, nicht doppelt');
    // Löschen
    root.querySelector('.expense-row [aria-label="Löschen"]').click();
    await wait(20);
    document.querySelector('.panel-dialog .btn-danger').click();
    await wait(80);
    assert.equal((await repo.listExpenses()).length, 2);
    assert.doesNotMatch(root.textContent, /null|undefined|NaN/);
    // Übersicht in den Sets zeigt Ausgaben und Bilanz
    dom.window.location.hash = '#/sets';
    await wait(120);
    assert.match(root.querySelector('.overview-spent').textContent, /Ausgegeben: .*€.*Bilanz/);
    assert.equal(root.querySelector('.overview-spent').getAttribute('href'), '#/ausgaben');
  });
});

describe('Oberfläche 3.1', () => {
  let dom;
  const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));
  before(() => {
    dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { url: 'https://localhost/#/sets', virtualConsole: new VirtualConsole(), pretendToBeVisual: true });
    for (const k of ['window', 'document', 'Node', 'HTMLElement', 'Event', 'KeyboardEvent', 'MouseEvent', 'getComputedStyle', 'File', 'Blob']) {
      globalThis[k] = k === 'window' ? dom.window : dom.window[k];
    }
    dom.window.scrollTo = () => {};
  });

  test('shareOrDownload: teilt Datei, wenn möglich; Abbrechen wird erkannt', async () => {
    const { shareOrDownload } = await import('../src/ui/share.js');
    const shared = [];
    const nav = { canShare: () => true, share: async (d) => { shared.push(d.files[0].name); } };
    assert.equal(await shareOrDownload('{}', 'mtg sammlung<Tim>.json', 'application/json', nav), 'shared');
    assert.deepEqual(shared, ['mtg sammlungTim.json']);
    const abort = { canShare: () => true, share: async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; } };
    assert.equal(await shareOrDownload('{}', 'a.json', 'application/json', abort), 'cancelled');
  });

  test('Sets: Standardländer-Panel mit Eingabe und +/−; Kartenblatt für Wald; gemeinsame Karten markiert', async () => {
    const tim = await makeRepo();
    const feli = await makeRepo();
    const repo = tim.repo;
    await repo.refreshSets();
    await repo.getSetPrints('aaa');
    await feli.repo.getSetPrints('aaa');
    await feli.repo.setProfileName('Feli');
    await feli.repo.setCount((await feli.repo.getSetPrints('aaa')).find((p) => p.cn === '3'), 'nonfoil', 2);
    await repo.importShare(await feli.repo.exportShare());
    const app = await import('../src/ui/app.js');
    const root = document.getElementById('app');
    app.createApp({ root, repo, win: dom.window, installer: { available: false, installed: true, isAndroid: false, onChange() {} } });
    await wait(80);
    const panel = root.querySelector('.basics-panel');
    assert.ok(panel, 'Panel oben in den Sets');
    assert.equal(panel.querySelectorAll('.basic-row').length, 6, 'ohne verschneite Länder');
    panel.querySelector('[aria-label="Wald mehr"]').click();
    await wait(30);
    assert.equal(repo.basics.Forest, 1);
    const input = panel.querySelector('input[aria-label="Anzahl Wald"]');
    input.value = '24'; input.dispatchEvent(new Event('change'));
    await wait(30);
    assert.equal(repo.basics.Forest, 24);
    assert.match(panel.querySelector('summary').textContent, /24 Stück/);
    assert.ok(root.querySelector('.overview .overview-value'), 'Gesamtwert ganz oben');
    await wait(60);
    assert.match(root.querySelector('.overview').textContent, /2 von 6 Magic-Karten/);
    assert.match(root.querySelector('.overview').textContent, /Wert der gemeinsamen Sammlung/);
    assert.equal(root.querySelector('main').firstElementChild.className, 'overview', 'Übersicht steht über allem');
    assert.ok(root.querySelector('.set-row .set-value'), 'Wert neben jedem Set');
    panel.querySelector('.check input').click();
    assert.equal(panel.querySelectorAll('.basic-row').length, 11, 'verschneite einblendbar');
    // Set-Ansicht: Wald gesammelt (aus Standardländern), Gegenzauber gemeinsam (von Feli)
    dom.window.location.hash = '#/set/aaa';
    await wait(100);
    const forest = root.querySelector('.tile[aria-label^="Forest"]'); // Testdaten: Forest ohne deutsche Version
    assert.ok(forest.classList.contains('owned'));
    assert.match(forest.querySelector('.badge-ok').textContent, /24×/);
    const counter = root.querySelector('.tile[aria-label^="Gegenzauber"]');
    assert.ok(counter.classList.contains('owned'));
    assert.ok(counter.querySelector('.badge-shared'), 'nur bei Feli → 👥');
    assert.match(root.querySelector('.set-progress').textContent, /2 von 6/);
    await wait(40);
    assert.match(root.querySelector('.set-progress .set-value').textContent, /€/);
    const strip = root.querySelector('.set-basics');
    assert.match(strip.textContent, /Standardländer in diesem Set \(1\)/);
    assert.match(strip.textContent, /Wald: 24 insgesamt/);
    assert.ok(strip.querySelector('.basic-print'));
    // Kartenblatt Wald: Standardland-Zähler
    forest.click();
    await wait(60);
    const sheet = document.querySelector('.panel-sheet');
    assert.match(sheet.querySelector('.basic-box').textContent, /Standardland Wald – Anzahl gilt für alle Sets/);
    sheet.querySelector('[aria-label="Wald weniger"]').click();
    await wait(30);
    assert.equal(repo.basics.Forest, 23);
    sheet.querySelector('[aria-label="Schließen"]').click();
    // Kartenblatt Gegenzauber: Felis Anzahl
    root.querySelector('.tile[aria-label^="Gegenzauber"]').click();
    await wait(60);
    assert.match(document.querySelector('.panel-sheet .linked-count').textContent, /Feli: 2×/);
    document.querySelector('.panel-sheet [aria-label="Schließen"]').click();
    // Einstellungen: verbundene Sammlung gelistet, trennbar
    dom.window.location.hash = '#/settings';
    await wait(80);
    assert.match(root.querySelector('.linked-list').textContent, /Feli/);
    assert.ok([...root.querySelectorAll('option')].some((o) => o.value === 'csv'));
    [...root.querySelectorAll('.linked-row button')][0].click();
    await wait(20);
    document.querySelector('.panel-dialog .btn-danger').click();
    await wait(40);
    assert.equal(repo.linked.length, 0);
    assert.match(root.querySelector('.linked-list').textContent, /Noch keine Sammlung verbunden/);
    assert.doesNotMatch(root.textContent, /null|undefined|NaN/);
  });
});

// ============================================================================================
// 13. Konfiguration & Sicherheitsdateien
// ============================================================================================
describe('Konfiguration und Auslieferung', () => {
  const read = async (p) => (await import('node:fs/promises')).readFile(new URL('../' + p, import.meta.url), 'utf8');

  test('CSP in index.html passt zu den Allowlists', async () => {
    const html = await read('index.html');
    const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /script-src 'self';/);
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    for (const host of config.ALLOWED_IMAGE_HOSTS) assert.ok(csp.includes('https://' + host), host);
    for (const host of config.ALLOWED_API_HOSTS) assert.ok(csp.includes('https://' + host), host);
    assert.match(html, /name="referrer" content="no-referrer"/);
    assert.doesNotMatch(html, /<script(?![^>]*src=)[^>]*>/, 'keine Inline-Skripte');
  });

  test('Service Worker cached alle App-Dateien und Version stimmt', async () => {
    const sw = await read('sw.js');
    const { readdir } = await import('node:fs/promises');
    const walk = async (dir) => (await readdir(new URL('../' + dir, import.meta.url), { withFileTypes: true }))
      .flatMap((d) => (d.isDirectory() ? [] : [`${dir}/${d.name}`]));
    const files = [
      ...(await walk('src')), ...(await walk('src/core')), ...(await walk('src/data')),
      ...(await walk('src/ui')), ...(await walk('src/ui/components')), ...(await walk('src/ui/views')),
    ];
    for (const f of files) assert.ok(sw.includes(`'./${f}'`), `${f} fehlt in sw.js`);
    assert.ok(sw.includes(`const VERSION = '${config.APP_VERSION}'`), 'SW-Version = App-Version');
    assert.match(sw, /cache: 'reload'/, 'Installation umgeht den HTTP-Cache');
    assert.doesNotMatch(sw, /\bcaches\.match\(/, 'nie versionsübergreifend aus allen Caches lesen');
    assert.match(sw, /new URL\('\.\/data\/'/, 'Kartenpaket wird nicht im SW-Cache gespeichert');
  });

  test('kein innerHTML, eval oder new Function im App-Code', async () => {
    const { readdir } = await import('node:fs/promises');
    const dirs = ['src', 'src/core', 'src/data', 'src/ui', 'src/ui/components', 'src/ui/views'];
    for (const d of dirs) {
      for (const f of await readdir(new URL('../' + d, import.meta.url))) {
        if (!f.endsWith('.js')) continue;
        const code = await read(`${d}/${f}`);
        const stripped = code.replace(/\/\/.*$/gm, '').replace(/'[^'\n]*'/g, "''");
        assert.doesNotMatch(stripped, /\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|\beval\(|new Function\(|document\.write/, `${d}/${f}`);
      }
    }
  });

  test('Manifest ist gültig und Icons existieren', async () => {
    const m = JSON.parse(await read('manifest.webmanifest'));
    assert.equal(m.display, 'standalone');
    assert.equal(m.lang, 'de');
    const { access } = await import('node:fs/promises');
    for (const icon of m.icons) await access(new URL('../' + icon.src, import.meta.url));
    assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
  });

  test('lokaler Server setzt Sicherheits-Header und blockiert Pfad-Tricks', async () => {
    const { server, SECURITY_HEADERS } = await import('../tools/serve.mjs');
    assert.equal(SECURITY_HEADERS['X-Frame-Options'], 'DENY');
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const ok = await fetch(base + '/');
      assert.equal(ok.status, 200);
      assert.match(ok.headers.get('content-security-policy'), /frame-ancestors 'none'/);
      assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
      for (const bad of ['/../package.json', '/%2e%2e/%2e%2e/etc/passwd', '/tests/app.test.mjs', '/node_modules/jsdom/package.json', '/.git/config']) {
        assert.equal((await fetch(base + bad)).status, 404, bad);
      }
      assert.equal((await fetch(base + '/', { method: 'POST' })).status, 405);
    } finally { await new Promise((r) => server.close(r)); }
  });
});

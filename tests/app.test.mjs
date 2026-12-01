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
import { Repository, localDate } from '../src/data/repository.js';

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
  raw({ n: 4, name: 'Counterspell', set: 'aaa', cn: 3, text: 'Counter target spell.', mana: '{U}{U}', cmc: 2, colors: ['U'], rarity: 'rare', released: '2024-02-01', eur: '3.00' }),
  raw({ n: 5, name: 'Forest', set: 'aaa', cn: 280, text: '({T}: Add {G}.)', type: 'Basic Land — Forest', mana: '', cmc: 0, colors: [], released: '2024-02-01', eur: '0.05' }),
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
  raw({ n: 13, name: 'Counterspell', set: 'bbb', cn: 13, text: 'Counter target spell.', mana: '{U}{U}', cmc: 2, colors: ['U'], rarity: 'uncommon', released: '2025-05-01', setName: 'BBB Masters' }),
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

const RAW_SETS = [
  { object: 'set', code: 'aaa', name: 'Alpha Test', set_type: 'expansion', released_at: '2024-02-01', card_count: 7, digital: false, icon_svg_uri: 'https://svgs.scryfall.io/sets/aaa.svg' },
  { object: 'set', code: 'bbb', name: 'BBB Masters', set_type: 'masters', released_at: '2025-05-01', card_count: 4, digital: false, icon_svg_uri: 'https://evil.example/x.svg' },
  { object: 'set', code: 'tok', name: 'Alpha Tokens', set_type: 'token', released_at: '2024-02-01', card_count: 1, digital: false, parent_set_code: 'aaa' },
  { object: 'set', code: 'ddd', name: 'Digital Only', set_type: 'alchemy', released_at: '2024-03-01', card_count: 50, digital: true },
  { object: 'set', code: 'eee', name: 'Empty', set_type: 'promo', released_at: '2024-03-01', card_count: 0, digital: false },
];

/** Simulierte Scryfall-API. pageSize klein, damit Paginierung getestet wird. */
function fakeApi({ pageSize = 2, failFirst = 0, failStatus = 429, contentType = 'application/json', nextPageHost = 'api.scryfall.com', failGerman = false } = {}) {
  const calls = [];
  let failures = failFirst;
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    if (failures > 0) { failures--; return new Response('{}', { status: failStatus, headers: { 'content-type': 'application/json' } }); }
    const u = new URL(url);
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': contentType } });
    if (u.pathname === '/sets') return json({ object: 'list', has_more: false, data: RAW_SETS });
    if (u.pathname === '/cards/search') {
      const q = u.searchParams.get('q');
      const page = Number(u.searchParams.get('page') || 1);
      let hits = [];
      const e = /e:([a-z0-9]+)/.exec(q);
      const o = /oracleid:([0-9a-f-]+)/.exec(q);
      const german = /lang:de/.test(q);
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
  assert.deepEqual(Object.keys(STORES).sort(), ['cards', 'collection', 'identities', 'meta', 'packs', 'setStatus', 'sets']);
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
    assert.deepEqual([...owned.querySelectorAll('.badge')].map((b) => b.textContent), ['✓ 3', '★', 'BBB']);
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

  test('filterBar: Status, Farben, Manawert, Sortierung, Richtung, Suche, Zähler', async () => {
    const changes = [];
    const bar = ui.filterBar.filterBar({ onChange: (c) => changes.push(c) });
    document.body.append(bar.el);
    const q = (sel) => bar.el.querySelector(sel);
    [...bar.el.querySelectorAll('[role=radio]')].find((b) => b.textContent === 'Fehlen noch').click();
    assert.equal(changes.at(-1).status, 'missing');
    q('[aria-label="Blau"]').click();
    q('[aria-label="Mehrfarbig"]').click();
    assert.deepEqual(changes.at(-1).colors, ['U', 'M']);
    assert.equal(q('[aria-label="Blau"]').getAttribute('aria-pressed'), 'true');
    assert.equal(q('[aria-label="Blau"] img').getAttribute('src'), 'https://svgs.scryfall.io/card-symbols/U.svg');
    q('[aria-label="Blau"]').click();
    assert.deepEqual(changes.at(-1).colors, ['M']);
    q('[aria-label="Manawert 7+"]').click();
    q('[aria-label="Manawert 2"]').click();
    assert.deepEqual(changes.at(-1).cmc, [7, 2]);
    assert.equal(q('.filter-count').textContent, '3', 'Status + Farbe + Manawert');
    const sel = q('select');
    sel.value = 'price'; sel.dispatchEvent(new Event('change'));
    assert.equal(changes.at(-1).sort, 'price');
    q('[aria-label="Sortierrichtung umkehren"]').click();
    assert.equal(changes.at(-1).dir, 'desc');
    const search = q('input[type=search]');
    search.value = '  Bolt\u0000 '; search.dispatchEvent(new Event('input'));
    await wait(250);
    assert.equal(changes.at(-1).text, 'Bolt');
    assert.equal(bar.el.querySelectorAll('option').length, Object.keys(SORTS).length - 1, '"Anzahl Sets" nur im Karten-Modus');
    assert.equal(bar.criteria.status, 'missing');
    bar.el.remove();
  });

  test('Filterblatt: Kartentyp, Seltenheit, Schlüsselwörter, Farbmodus, Sets, Zurücksetzen', async () => {
    const changes = [];
    const sets = [{ code: 'aaa', name: 'Alpha Test' }, { code: 'bbb', name: 'BBB Masters' }];
    const bar = ui.filterBar.filterBar({ onChange: (c) => changes.push(c), sets, showSetSort: true });
    bar.setGroups(buildGroups([...setPrints('aaa'), ...setPrints('bbb')], 'global'));
    document.body.append(bar.el);
    bar.el.querySelector('.filter-btn').click();
    const sheet = document.querySelector('.panel-sheet');
    const chip = (label) => [...sheet.querySelectorAll('.chip')].find((c) => c.textContent.startsWith(label));
    chip('Kreatur').click();
    chip('Legendär').click();
    assert.deepEqual(changes.at(-1).types, ['creature', 'legendary']);
    chip('Mythic').click();
    assert.deepEqual(changes.at(-1).rarities, ['mythic']);
    assert.ok(chip('Fliegend · 1'), 'Schlüsselwort deutsch mit Anzahl');
    chip('Fliegend').click();
    assert.deepEqual(changes.at(-1).keywords, ['Flying']);
    const kwSearch = sheet.querySelector('input[aria-label="Schlüsselwort suchen"]');
    kwSearch.value = 'wach'; kwSearch.dispatchEvent(new Event('input'));
    assert.ok(chip('Wachsamkeit'));
    assert.ok(chip('Fliegend'), 'gewählte bleiben sichtbar');
    const exact = sheet.querySelector('input[name=colorMode][value=exact]');
    exact.checked = true; exact.dispatchEvent(new Event('change'));
    assert.equal(changes.at(-1).colorMode, 'exact');
    const setSearch = sheet.querySelector('input[aria-label="Set suchen"]');
    setSearch.value = 'bbb'; setSearch.dispatchEvent(new Event('input'));
    assert.equal(sheet.querySelectorAll('.set-checks input').length, 1);
    const box = sheet.querySelector('.set-checks input');
    box.checked = true; box.dispatchEvent(new Event('change'));
    assert.deepEqual(changes.at(-1).sets, ['bbb']);
    assert.equal(bar.el.querySelector('.filter-count').textContent, '4', 'Typ + Seltenheit + Schlüsselwort + Set');
    [...sheet.querySelectorAll('button')].find((b) => b.textContent === 'Alle Filter zurücksetzen').click();
    const last = changes.at(-1);
    assert.deepEqual([last.types, last.rarities, last.keywords, last.sets, last.colors], [[], [], [], [], []]);
    assert.equal(last.colorMode, 'any');
    assert.equal(bar.el.querySelector('.filter-count').hidden, true);
    assert.equal(document.querySelectorAll('.panel-sheet').length, 0, 'Blatt geschlossen');
    bar.el.remove();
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
    assert.equal(panel.querySelectorAll('.variant').length, 8, '4 Drucke × 2 Finishes');
    assert.match(panel.querySelector('.hint').textContent, /zählen nicht extra/);
    assert.equal(panel.querySelectorAll('.variant .veil').length, 8, 'alles ausgegraut');
    assert.ok(panel.querySelector('.sheet-img-wrap').classList.contains('missing'));

    // Foil-Showcase hinzufügen
    const row = [...panel.querySelectorAll('.variant')].find((v) => /Foil/.test(v.textContent) && /Showcase/.test(v.textContent));
    row.querySelector('[aria-label="Foil hinzufügen"]').click();
    await wait(30);
    const p301 = aaa.find((p) => p.cn === '301');
    assert.equal(repo.collection.count(p301.id, 'foil'), 1);
    assert.equal(panel.querySelectorAll('.variant .veil').length, 7);
    assert.ok(panel.querySelector('.set-section-title .badge-ok'));
    // Bild auf diese Variante umschalten
    const newRow = [...panel.querySelectorAll('.variant.owned')][0];
    newRow.querySelector('.thumb').click();
    assert.match(panel.querySelector('.sheet-img').getAttribute('src'), /normal\/front\/502\.jpg/);
    assert.ok(panel.querySelector('.sheet-img-wrap').classList.contains('foil'));
    // Entfernen
    newRow.querySelector('[aria-label="Foil entfernen"]').click();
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
    assert.equal(ui.app.NAV_ITEMS.length, 4);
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
      assert.match(root().querySelector('.set-progress').textContent, /0 \/ 6/);
      assert.equal(root().querySelector('.back').hidden, false);
      root().querySelector('.tile[aria-label^="Grizzly"]').click();
      await wait(30);
      const plus = document.querySelector('.panel-sheet [aria-label="Normal hinzufügen"]');
      plus.click();
      await wait(40);
      document.querySelector('.panel-sheet [aria-label="Schließen"]').click();
      assert.match(root().querySelector('.set-progress').textContent, /1 \/ 6/);
      assert.ok(root().querySelector('.tile[aria-label^="Grizzly"]').classList.contains('owned'));
      [...root().querySelectorAll('[role=radio]')].find((b) => b.textContent === 'Gesammelt').click();
      assert.equal(root().querySelectorAll('.tile').length, 1);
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
      root().querySelector('[aria-label="Blau"]').click();
      assert.equal(root().querySelectorAll('.tile').length, 2);
      root().querySelector('[aria-label="Manawert 1"]').click();
      assert.deepEqual([...root().querySelectorAll('.tile')].map((t) => t.getAttribute('aria-label')), ['Delver der Geheimnisse // Insektenartige Abscheulichkeit, fehlt']);
      root().querySelector('[aria-label="Blau"]').click();
      root().querySelector('[aria-label="Manawert 1"]').click();
      [...root().querySelectorAll('[role=radio]')].find((b) => b.textContent === 'Gesammelt').click();
      assert.equal(root().querySelectorAll('.tile').length, 1);
      [...root().querySelectorAll('[role=radio]')].find((b) => b.textContent === 'Alle').click();
      const search = root().querySelector('input[type=search]');
      search.value = 'neutralisiere'; search.dispatchEvent(new Event('input'));
      await wait(260);
      assert.equal(root().querySelectorAll('.tile').length, 1, 'Suche im deutschen Text');
      search.value = ''; search.dispatchEvent(new Event('input'));
      await wait(260);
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
      for (const hash of ['#/sets', '#/set/aaa', '#/cards', '#/pack', '#/settings', '#/sets']) {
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
    assert.match(s2.el.querySelector('.variant .tags').textContent, /nur Englisch/);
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
    const de = root.querySelector('input[name=cardLanguage][value=de]');
    de.checked = true; de.dispatchEvent(new Event('change'));
    const sets = root.querySelector('input[name=startMode][value=sets]');
    sets.checked = true; sets.dispatchEvent(new Event('change'));
    await wait(20);
    assert.equal(repo.settings.cardLanguage, 'de');
    assert.equal(repo.settings.startMode, 'sets');
    assert.deepEqual(ui.app.NAV_ITEMS.map((n) => n.label), ['Sets', 'Karten', 'Booster', 'Einstellungen']);
    assert.ok(app);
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

// Reine Logik: Sicherheit, Identität, Varianten, Filter, Backup, Formate, Decks, Spiel, Codec, Sync-Kern, Auslieferung
import {
  config, test, describe, before, assert, sec, identityKey, canonicalRulesText, cyrb53, variants, slimCard, slimSet, slimLocalized, attachLocalized, localized, displayName, smallImage, keywordLabel, Collection, completion, totalOf, entryFromPrint, buildGroups, summarize, mergeSummary, applyCriteria, defaultCriteria, colorCategory, typeCategory, typeCategories, matchesColors, cmcBucket, activeFilterCount, keywordStats, STATUS_FILTERS, SORTS, buildExport, parseImport, migrate, createBus, Repository, formats, decks, game, OPPONENTS, opponentLibrary, codec, expenses, syncCore, createSupabaseTransport, syncErrorMessage, colorBreakdown, uuid, img, BOLT, RAW_CARDS, RAW_DE, RAW_SETS, fakeApi, slim, setPrints, makeRepo, card, mergeCollections, basics,
} from './helpers.mjs';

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

describe('Standardländer je Druck im Set', () => {
  test('splitBasicPrints: jedes Land eine Kachel; Besitz je Druck, allgemeine Länder nur für normale Drucke; Statusfilter', async () => {
    const { splitBasicPrints } = await import('../src/core/groups.js');
    const { printOwnership } = await import('../src/core/filters.js');
    const forest = setPrints('aaa').find((p) => p.name === 'Forest');
    const full = { ...forest, id: uuid(9001), cn: '281', fullArt: true, promoTypes: ['fullart'] };
    const groups = buildGroups([...setPrints('aaa'), full], 'set');
    const split = splitBasicPrints(groups);
    const tiles = split.filter((g) => g.basicPrint);
    assert.deepEqual(tiles.map((g) => g.cn), ['280', '281']);
    assert.equal(split.length, groups.length + 1, 'nur Länder werden aufgeteilt');
    assert.equal(splitBasicPrints(split).length, split.length, 'doppelt aufteilen ändert nichts');
    const col = new Collection();
    assert.equal(printOwnership(tiles[0], col).owned, false);
    col.setCount(full, 'foil', 2);
    assert.deepEqual([printOwnership(tiles[0], col).owned, printOwnership(tiles[1], col).copies, printOwnership(tiles[1], col).foilOnly], [false, 2, true]);
    assert.ok(printOwnership(tiles[1], col).tag, 'Spezial-Art hat ein Schild');
    const withGeneric = mergeCollections(col.toArray(), basics.basicEntries({ Forest: 20 }, { Forest: forest.identity }));
    assert.equal(printOwnership(tiles[0], withGeneric).copies, 20, 'allgemeine Wälder zählen beim normalen Druck');
    assert.equal(printOwnership(tiles[1], withGeneric).copies, 2, 'aber nicht bei Full Art');
    const missing = applyCriteria(split, { status: 'missing' }, col).filter((g) => g.basicPrint).map((g) => g.cn);
    assert.deepEqual(missing, ['280']);
    assert.deepEqual(applyCriteria(split, { status: 'owned' }, col).filter((g) => g.basicPrint).map((g) => g.cn), ['281']);
  });
});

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

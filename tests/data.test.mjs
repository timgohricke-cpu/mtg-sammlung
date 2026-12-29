// Daten: Scryfall-Client, Speicher, Repository, Kartenpaket, Standardländer, verbundene Sammlungen, Werte
import {
  config, test, describe, before, assert, JSDOM, sec, entryFromPrint, buildExport, parseImport, createScryfallClient, ApiError, MemoryAdapter, IndexedDbAdapter, STORES, Repository, localDate, WEEK_MS, flattenSummary, formats, decks, codec, basics, expenses, mergeCollections, parseShare, buildShare, createPackageClient, PackageError, banlistFromOracle, buildPackage, writePackage, streamJsonArray, streamJsonLines, uuid, img, RAW_CARDS, RAW_DE, RAW_SETS, fakeApi, slim, makeRepo, card, packageFixture, makePkgRepo, sleep,
} from './helpers.mjs';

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

describe('Repository: Decks, Bannlisten, Wochen-Update, Backup', () => {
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

  test('Sofort benutzbar: eigene Sets werden zuerst installiert, Kartenliste meldet erste Karten vorab', async () => {
    const fx = await packageFixture();
    const { repo } = await makePkgRepo(fx);
    const bolt = slim(10); // eine Karte aus BBB besitzen → BBB zuerst, obwohl AAA älter/kleiner ist
    await repo.setCount(bolt, 'nonfoil', 1);
    const order = [];
    repo.bus.on('set-loaded', (c) => order.push(c));
    await repo.installPackage();
    assert.equal(order[0], 'bbb');
    repo.chunk = 2;
    const partials = [];
    const all = await repo.getAllSummaries({ onPartial: (p) => partials.push(p.length) });
    assert.equal(partials.length, 1, 'einmal vorab');
    assert.ok(partials[0] < all.length);
    assert.equal(await repo.getAllSummaries(), all, 'danach aus dem Speicher');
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

// Gemeinsame Live-Sammlung mit zwei simulierten Handys
import {
  test, describe, assert, Repository, syncCore, SyncService, FakeSyncServer, makeRepo, sleep, until,
} from './helpers.mjs';

describe('Gemeinsame Live-Sammlung: zwei Handys', () => {
  // Warten, bis alles übertragen ist (statt fester Zeiten): keine offenen Live-Meldungen, keine wartenden Änderungen.
  const ALL = [];
  const settle = async () => {
    await sleep(2);
    await until(() => ALL.every(({ sync, server }) => server.pending === 0 && (sync.status !== 'live' || (sync.outbox.size === 0 && !sync._flushing && !sync._connecting))), 3000, 2);
    await sleep(5);
  };
  const SERVER = { url: 'https://abcdefghijklmnopqrst.supabase.co', key: 'sb_publishable_abcdefghijklmnopqrstuvwxyz' };
  async function phone(server, name, storage = null) {
    const { repo } = await makeRepo();
    if (storage) { repo.storage = storage; await repo.init(); }
    await repo.refreshSets();
    await repo.setProfileName(name);
    const t = server.transport(name);
    const sync = await new SyncService({ repo, win: null, transportFactory: async () => t, defaultServer: SERVER, flushDelay: 0 }).init();
    ALL.push({ sync, server });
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
    await settle();
    assert.equal(count(B.repo, B.p('301'), 'foil'), 2);
    // B entfernt → A sieht es, Karte verschwindet ganz
    await B.repo.setCount(B.p('301'), 'foil', 0);
    await settle();
    assert.equal(A.repo.collection.get(A.p('301').id), null);
    await B.repo.setBasic('Forest', 14);
    await settle();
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
    await settle();
    assert.equal(count(A.repo, A.p('1')), 2);
    assert.equal(count(B.repo, B.p('1')), 2);
    // Antwort geht verloren, nachdem der Server schon gezählt hat → erneutes Senden mit gleicher ID
    A.t.failAfterPush = true;
    await A.repo.addCopy(A.p('1'), 'nonfoil', 1);
    await settle();
    assert.equal(A.sync.state().status, 'offline');
    await A.sync.connect();
    await settle();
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
    await settle();
    assert.equal(count(B.repo, B.p('1')), 0, 'offline nichts empfangen');
    B.t.online = true;
    await B.sync.connect();
    await settle();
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
    const sync2 = await new SyncService({ repo: repo2, win: null, transportFactory: async () => A.t, defaultServer: SERVER, flushDelay: 0 }).init();
    ALL.push({ sync: sync2, server });
    assert.equal(sync2.room.id, room.id);
    await sync2.connect();
    await settle();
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
    await settle();
    assert.equal(count(A.repo, A.p('1')), 1, 'nach dem Verlassen nicht mehr geteilt');
    assert.deepEqual(await B.sync.backupInfo(), { entries: 1, at: (await B.sync.backupInfo()).at });
    assert.equal(await B.sync.restoreBackup(), true);
    assert.equal(count(B.repo, B.p('2')), 4);
    assert.equal(count(B.repo, B.p('1')), 0);
    assert.equal(server.rooms.get(room.id).members.size, 1);
    await A.sync.leave();
    assert.equal(server.rooms.size, 1, 'Sammlung bleibt für den Dauerlink erhalten');
    await B.sync.join(room.code, { mode: 'replace' });
    await settle();
    assert.equal(count(B.repo, B.p('1')), 1, 'Wieder beitreten: alles wieder da');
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
    await settle();
    assert.equal(count(B.repo, B.p('3')), 2, 'importierte Karten werden geteilt');
    // Vom Server abgelehnte Daten blockieren die Warteschlange nicht
    const realPush = A.t.push;
    A.t.push = async () => { const e = new Error('violates check constraint'); e.code = '23514'; throw e; };
    await A.repo.addCopy(A.p('3'), 'nonfoil', 1);
    await settle();
    A.t.push = realPush;
    assert.equal(A.sync.outbox.size, 0, 'abgelehnter Block verworfen');
    assert.equal(count(A.repo, A.p('3')), 2, 'Server-Stand wiederhergestellt');
    await A.repo.addCopy(A.p('3'), 'nonfoil', 1);
    await settle();
    assert.equal(count(B.repo, B.p('3')), 3, 'danach geht es normal weiter');
    assert.equal(B.repo.basics.Swamp, 4);
    await B.repo.wipeAll();
    assert.equal(B.sync.active, false, 'Löschen trennt zuerst');
    await settle();
    assert.equal(count(A.repo, A.p('3')), 3, 'die gemeinsame Sammlung bleibt');
  });
});

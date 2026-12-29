// Oberfläche (jsdom): Decks, Testspiel, Installieren, Standardländer, Ausgaben, gemeinsame Sammlung
import {
  test, describe, before, assert, sec, decks, basics, syncCore, SyncService, FakeSyncServer, uuid, makeRepo, domGlobals, newDom, until,
} from './helpers.mjs';

describe('Oberfläche: Decks, Testspiel, Installieren', () => {
  let dom;
  let ui;
  const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));

  before(async () => {
    dom = newDom('https://localhost/#/sets');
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

describe('Oberfläche: Gemeinsame Sammlung', () => {
  let dom;
  const wait = (ms = 50) => new Promise((r) => setTimeout(r, ms));
  before(() => {
    dom = newDom('https://localhost/mtg/#/settings');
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
    const dom2 = newDom(syncCore.inviteLink('https://localhost/mtg/', sync.room.code, sync.serverConfig()));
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
    jd.querySelector('input[aria-label="Dein Name"]').value = 'Feli';
    [...jd.querySelectorAll('button')].find((x) => x.textContent === 'Beitreten').click();
    await wait(200);
    assert.equal(sync2.active, true);
    assert.equal(sync2.room.members, 2);
    assert.equal(repo.collection.count(bp.id, 'nonfoil'), 1, 'Feli\'s Karte ist live bei Tim');
    assert.equal(dom2.window.location.hash, '#/sets', 'nach dem Beitreten direkt zur Sammlung');
    assert.match(root2.querySelector('.sync-pill').textContent, /Tims Sammlung/);
    // Dauerlink erneut öffnen → schon verbunden
    dom2.window.location.hash = '#/verbinden/' + syncCore.formatRoomCode(sync.room.code);
    await wait(80);
    assert.equal(dom2.window.location.hash, '#/sets');
    assert.equal(dom2.window.document.querySelector('.panel-dialog'), null, 'kein Dialog');
    dom2.window.location.hash = '#/settings';
    await wait(80);
    assert.match(root2.querySelector('.sync-section').textContent, /2 Geräte verbunden/);
    assert.equal(root2.querySelector('.permalink').value, syncCore.inviteLink('https://localhost/mtg/', sync.room.code, sync2.serverConfig()));
    // Verlassen
    [...root2.querySelectorAll('.sync-section button')].find((x) => x.textContent === 'Verlassen').click();
    await wait(30);
    dom2.window.document.querySelector('.panel-dialog .btn-danger').click();
    await wait(120);
    assert.equal(sync2.active, false);
    assert.match(root2.querySelector('.sync-section').textContent, /erstellen/);
    assert.doesNotMatch(root2.textContent + root.textContent, /undefined|NaN|\[object/);
    domGlobals(dom);
  });
});

describe('Oberfläche: Ausgaben', () => {
  let dom;
  const wait = (ms = 50) => new Promise((r) => setTimeout(r, ms));
  before(() => {
    dom = newDom('https://localhost/#/sets');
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

describe('Oberfläche: Standardländer, Werte, Teilen', () => {
  let dom;
  const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));
  before(() => {
    dom = newDom('https://localhost/#/sets');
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
    assert.equal(root.querySelector('.set-basics'), null, 'keine eigene Länderleiste mehr – Länder stehen im Raster');
    // Kartenblatt Wald (Set-Kachel): zählt genau diesen Druck, ohne allgemeinen Länder-Zähler
    forest.click();
    await wait(60);
    const sheet = document.querySelector('.panel-sheet');
    assert.equal(sheet.querySelector('.basic-box'), null);
    sheet.querySelector('[aria-label="Normal hinzufügen"]').click();
    await wait(30);
    assert.equal(repo.collection.count(uuid(5), 'nonfoil'), 1, 'Druck aus dem Set eingetragen');
    assert.equal(repo.basicTotals().Forest.total, 25, 'zählt zu den Standardländern insgesamt');
    sheet.querySelector('[aria-label="Schließen"]').click();
    await wait(30);
    assert.match(root.querySelector('.tile[aria-label^="Forest"] .badge-ok').textContent, /25×/);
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

describe('Oberfläche: Schnell eintragen', () => {
  test('Antippen = +1 mit Rückgängig, lange drücken öffnet Details, Einstellung bleibt', async () => {
    const dom = newDom('https://localhost/#/set/aaa');
    const { repo } = await makeRepo();
    await repo.refreshSets();
    const { createApp } = await import('../src/ui/app.js');
    const root = dom.window.document.getElementById('app');
    createApp({ root, repo, win: dom.window, installer: { available: false, installed: true, isAndroid: false, onChange() {} } });
    await until(() => root.querySelector('.tile[aria-label^="Gegenzauber"]'));
    const toggle = root.querySelector('.quick-toggle');
    assert.equal(toggle.getAttribute('aria-pressed'), 'false');
    toggle.click();
    await until(() => repo.settings.quickAdd === true);
    assert.match(root.querySelector('.quick-hint').textContent, /Antippen = \+1/);
    root.querySelector('.tile[aria-label^="Gegenzauber"]').click();
    await until(() => repo.collection.count(uuid(4), 'nonfoil') === 1);
    assert.equal(dom.window.document.querySelector('.panel-sheet'), null, 'kein Kartenblatt');
    const t = await until(() => [...dom.window.document.querySelectorAll('.toast')].find((x) => /Gegenzauber \+1 \(jetzt 1×\)/.test(x.textContent)));
    t.querySelector('button').click();
    await until(() => repo.collection.count(uuid(4), 'nonfoil') === 0);
    await until(() => !root.querySelector('.tile[aria-label^="Gegenzauber"]').classList.contains('owned'));
    root.querySelector('.tile[aria-label^="Gegenzauber"]').dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await until(() => dom.window.document.querySelector('.panel-sheet'));
    assert.equal(repo.collection.count(uuid(4), 'nonfoil'), 0, 'Details öffnen trägt nichts ein');
  });
});

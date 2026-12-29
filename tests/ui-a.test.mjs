// Oberfläche (jsdom): Navigation, Sets, Karten, Kartenblatt, Filter, Modi
import {
  config, test, describe, before, assert, VirtualConsole, Collection, buildGroups, SORTS, decks, img, setPrints, makeRepo, card, newDom,
} from './helpers.mjs';

describe('Oberfläche: Grundfunktionen', () => {
  let dom;
  let ui;
  const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));

  before(async () => {
    const vc = new VirtualConsole(); // "Not implemented"-Meldungen von jsdom unterdrücken
    dom = newDom('https://localhost/#/sets', vc);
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

describe('Oberfläche: Sprache, Mana-Symbole, Startmodus', () => {
  let dom;
  let ui;
  const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

  before(async () => {
    dom = newDom('https://localhost/');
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

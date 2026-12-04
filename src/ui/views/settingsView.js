// Einstellungen, Sicherung (Export/Import), Speicher und Datenschutz.
import { h, fill } from '../dom.js';
import { installBanner } from '../components/installBanner.js';
import { progressBar } from '../components/overlay.js';
import { shareOrDownload } from '../share.js';
import { APP_VERSION, LIMITS, SET_TYPE_LABEL } from '../../config.js';
import { clampInt } from '../../core/security.js';
import { syncSection } from '../components/syncPanel.js';

function radioGroup(name, label, options, value, onChange) {
  return h('fieldset', { class: 'field' },
    h('legend', { text: label }),
    options.map((o) => {
      const input = h('input', { type: 'radio', name, value: o.value, checked: o.value === value });
      input.addEventListener('change', () => { if (input.checked) onChange(o.value); });
      return h('label', { class: 'radio' }, input, h('span', { text: o.label }));
    }));
}

export function mount(container, ctx) {
  const { repo, toast } = ctx;
  ctx.setTitle('Einstellungen');
  const s = repo.settings;

  const typeBoxes = Object.entries(SET_TYPE_LABEL).map(([type, label]) => {
    const box = h('input', { type: 'checkbox', checked: !(s.hiddenSetTypes || []).includes(type) });
    box.addEventListener('change', () => {
      const hidden = new Set(repo.settings.hiddenSetTypes || []);
      if (box.checked) hidden.delete(type); else hidden.add(type);
      repo.updateSettings({ hiddenSetTypes: [...hidden] });
    });
    return h('label', { class: 'check' }, box, h('span', { text: label }));
  });

  const goal = h('input', { class: 'input input-narrow', type: 'number', min: '1', max: '36', value: String(s.dailyPackGoal), 'aria-label': 'Booster pro Tag' });
  goal.addEventListener('change', () => { const v = clampInt(goal.value, 1, 36); goal.value = String(v); repo.updateSettings({ dailyPackGoal: v }); });

  // --- Sicherung ---
  const exportBtn = h('button', { class: 'btn btn-primary', type: 'button', text: 'Sammlung exportieren' });
  exportBtn.addEventListener('click', async () => {
    const json = await repo.exportJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mtg-sammlung-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Sicherung erstellt');
  });

  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden', id: 'import-file' });
  const importMode = h('select', { class: 'select', 'aria-label': 'Importmodus' },
    h('option', { value: 'merge', text: 'Zusammenführen (höhere Anzahl gewinnt)' }),
    h('option', { value: 'replace', text: 'Ersetzen (aktuelle Sammlung überschreiben)' }));
  const importBtn = h('button', { class: 'btn', type: 'button', text: 'Sicherung importieren…', on: { click: () => fileInput.click() } });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    if (file.size > LIMITS.maxImportBytes) { toast('Datei ist zu groß', { type: 'error' }); return; }
    if (importMode.value === 'replace') {
      const ok = await ctx.confirm({ title: 'Sammlung ersetzen?', text: 'Deine aktuelle Sammlung wird durch die Sicherung ersetzt.', confirmLabel: 'Ersetzen', danger: true });
      if (!ok) return;
    }
    const result = await repo.importJson(await file.text(), importMode.value);
    if (!result.ok) toast(result.errors.join(' · '), { type: 'error', duration: 6000 });
    else toast(`${result.data.entries.length} Einträge importiert${result.errors.length ? ' · ' + result.errors.join(' · ') : ''}`);
  });

  // --- Speicher ---
  const storageInfo = h('p', { class: 'muted', text: 'Speicher wird ermittelt…' });
  async function renderStorage() {
    const nav = globalThis.navigator;
    if (!nav || !nav.storage || !nav.storage.estimate) { storageInfo.textContent = 'Speicherinfo nicht verfügbar.'; return; }
    const { usage = 0, quota = 0 } = await nav.storage.estimate();
    const persisted = nav.storage.persisted ? await nav.storage.persisted() : false;
    storageInfo.textContent = `Belegt: ${(usage / 1048576).toFixed(1)} MB von ${(quota / 1048576).toFixed(0)} MB · ${persisted ? 'dauerhaft geschützt' : 'Browser darf bei Platzmangel löschen'}`;
  }
  const persistBtn = h('button', { class: 'btn', type: 'button', text: 'Speicher dauerhaft schützen' });
  persistBtn.addEventListener('click', async () => {
    const ok = globalThis.navigator?.storage?.persist ? await navigator.storage.persist() : false;
    toast(ok ? 'Speicher ist jetzt geschützt' : 'Der Browser hat das abgelehnt – installiere die App auf dem Startbildschirm und versuche es erneut');
    renderStorage();
  });

  const clearCacheBtn = h('button', { class: 'btn', type: 'button', text: 'Kartendaten-Cache leeren' });
  clearCacheBtn.addEventListener('click', async () => {
    const ok = await ctx.confirm({ title: 'Cache leeren?', text: 'Geladene Set-Daten werden gelöscht und bei Bedarf neu geladen. Deine Sammlung bleibt erhalten.', confirmLabel: 'Leeren' });
    if (!ok) return;
    await repo.clearCache();
    toast('Cache geleert');
    renderStorage();
  });

  const wipeBtn = h('button', { class: 'btn btn-danger', type: 'button', text: 'Alles löschen' });
  wipeBtn.addEventListener('click', async () => {
    const ok = await ctx.confirm({
      title: 'Wirklich alles löschen?',
      text: 'Sammlung, Booster-Verlauf, Einstellungen und Cache werden unwiderruflich gelöscht. Exportiere vorher eine Sicherung!',
      confirmLabel: 'Endgültig löschen', danger: true, requireText: 'LÖSCHEN',
    });
    if (!ok) return;
    await repo.wipeAll();
    toast('Alle Daten gelöscht');
    ctx.navigate('#/sets');
  });

  // --- Wöchentliches Update ---
  const updInfo = h('p', { class: 'muted small' });
  const updProgress = h('div', { class: 'dl-status', 'aria-live': 'polite' });
  const renderUpd = async () => {
    const at = await repo.lastUpdate();
    const bl = await repo.getBanlist();
    const pkg = await repo.packageInfo();
    updInfo.textContent = `${pkg ? `Kartenstand: ${pkg.generatedAt ? new Date(pkg.generatedAt).toLocaleDateString('de-DE') : '–'} · ` : 'Kartenpaket noch nicht geladen · '}Letztes Wochen-Update: ${at ? new Date(at).toLocaleString('de-DE') : 'noch nie'} · Bannlisten: ${bl ? new Date(bl.fetchedAt).toLocaleDateString('de-DE') + ` (${Object.keys(bl.formats).length} Formate)` : 'noch nicht geladen'}`;
  };
  const autoBox = h('input', { type: 'checkbox', checked: s.autoUpdate !== false });
  autoBox.addEventListener('change', () => repo.updateSettings({ autoUpdate: autoBox.checked }));
  const updBtn = h('button', { class: 'btn btn-primary', type: 'button', text: 'Jetzt aktualisieren' });
  updBtn.addEventListener('click', async () => {
    updBtn.disabled = true;
    try {
      const r = await repo.runWeeklyUpdate({ force: true, onProgress: ({ text, done, total }) => fill(updProgress, h('span', { text }), total ? progressBar((done / total) * 100, 'Update') : null) });
      toast(`Update fertig: ${r.newSets.length} neue Sets, ${r.refreshed} Sets aktualisiert, ${r.banlists} Bannlisten${r.remaining ? ` – ${r.remaining} Sets folgen beim nächsten Start` : ''}.`, { duration: 6000 });
    } catch (err) { toast(err.message || 'Update fehlgeschlagen', { type: 'error' }); }
    updBtn.disabled = false;
    fill(updProgress);
    renderUpd();
  });
  renderUpd();

  // --- Sammlungen verbinden ---
  const nameInput = h('input', { class: 'input', type: 'text', maxlength: '30', placeholder: 'z. B. Tim', 'aria-label': 'Dein Name', autocomplete: 'off' });
  repo.getProfile().then((p) => { nameInput.value = p.name || ''; });
  nameInput.addEventListener('change', async () => { const p = await repo.setProfileName(nameInput.value); nameInput.value = p.name; });
  const shareBtn = h('button', { class: 'btn btn-primary', type: 'button', text: '📤 Meine Sammlung teilen' });
  shareBtn.addEventListener('click', async () => {
    if (!nameInput.value.trim()) { toast('Bitte zuerst deinen Namen eintragen.', { type: 'error' }); nameInput.focus(); return; }
    await repo.setProfileName(nameInput.value);
    const json = await repo.exportShare();
    const r = await shareOrDownload(json, `mtg-sammlung-${repo.profile.name}.json`, 'application/json');
    if (r !== 'cancelled') toast('Schick die Datei an die Person, mit der du die Sammlung verbinden willst (z. B. per WhatsApp).', { duration: 6000 });
  });
  const linkInput = h('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden' });
  const linkBtn = h('button', { class: 'btn', type: 'button', text: '📥 Geteilte Sammlung hinzufügen', on: { click: () => linkInput.click() } });
  linkInput.addEventListener('change', async () => {
    const file = linkInput.files && linkInput.files[0];
    linkInput.value = '';
    if (!file) return;
    if (file.size > LIMITS.maxImportBytes) { toast('Datei ist zu groß', { type: 'error' }); return; }
    const r = await repo.importShare(await file.text());
    if (!r.ok) { toast(r.errors.join(' · '), { type: 'error', duration: 6000 }); return; }
    toast(`${r.updated ? 'Aktualisiert' : 'Verbunden'}: Sammlung von ${r.profile.name} (${r.cards} Einträge)`);
    renderLinked();
  });
  const showLinked = h('input', { type: 'checkbox', checked: s.showLinked !== false });
  showLinked.addEventListener('change', () => repo.updateSettings({ showLinked: showLinked.checked }));
  const linkedList = h('div', { class: 'linked-list' });
  function renderLinked() {
    fill(linkedList, repo.linked.length ? repo.linked.map((p) => h('div', { class: 'linked-row' },
      h('span', { 'aria-hidden': 'true', text: '👥' }),
      h('div', { class: 'grow' }, h('strong', { text: p.name }),
        h('span', { class: 'muted small', text: `${p.entries.length} Einträge · Stand ${p.exportedAt ? new Date(p.exportedAt).toLocaleString('de-DE') : '–'}` })),
      h('button', { class: 'btn btn-small btn-danger', type: 'button', text: 'Trennen', on: { click: async () => {
        const ok = await ctx.confirm({ title: 'Verbindung trennen?', text: `Die Sammlung von ${p.name} wird nicht mehr angezeigt. Deine eigene Sammlung bleibt unverändert.`, confirmLabel: 'Trennen', danger: true });
        if (ok) { await repo.removeLinked(p.id); renderLinked(); }
      } } })))
      : h('p', { class: 'muted small', text: 'Noch keine Sammlung verbunden.' }));
  }
  renderLinked();

  // --- Ganze Sammlung als Liste exportieren ---
  const listFormat = h('select', { class: 'select', 'aria-label': 'Format der Liste' },
    h('option', { value: 'text', text: 'Liste „4 Kartenname“ (z. B. Moxfield, Archidekt)' }),
    h('option', { value: 'csv', text: 'CSV mit Set, Nummer und Foil' }));
  const listScope = h('select', { class: 'select', 'aria-label': 'Welche Karten' },
    h('option', { value: 'own', text: 'Nur meine Karten' }),
    h('option', { value: 'all', text: 'Gemeinsam mit verbundenen Sammlungen' }));
  const listOut = () => repo.exportCollectionList({ format: listFormat.value, scope: listScope.value });
  const copyList = h('button', { class: 'btn', type: 'button', text: 'Kopieren' });
  copyList.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(listOut()); toast('Sammlungsliste kopiert'); } catch { toast('Kopieren nicht möglich – bitte „Teilen/Speichern“ nutzen', { type: 'error' }); }
  });
  const fileList = h('button', { class: 'btn btn-primary', type: 'button', text: 'Teilen / Speichern' });
  fileList.addEventListener('click', () => {
    const csv = listFormat.value === 'csv';
    shareOrDownload(listOut(), `mtg-sammlung-liste-${new Date().toISOString().slice(0, 10)}.${csv ? 'csv' : 'txt'}`, csv ? 'text/csv' : 'text/plain');
  });

  const live = syncSection(ctx);
  container.append(
    installBanner(ctx),
    live.el,
    h('section', { class: 'card-section' },
      h('h2', { text: 'Sammlung als Datei teilen' }),
      h('p', { class: 'muted small', text: 'Ohne Server: Teile deine Sammlung als Datei (z. B. per WhatsApp). Die andere Person fügt sie hier hinzu – dann seht ihr eure Karten gemeinsam. Für den neuesten Stand einfach erneut teilen und hinzufügen; es wird aktualisiert, nicht doppelt gezählt.' }),
      h('label', { class: 'field' }, h('span', { text: 'Dein Name' }), nameInput),
      h('div', { class: 'row wrap' }, shareBtn, linkBtn, linkInput),
      linkedList,
      h('label', { class: 'check' }, showLinked, h('span', { text: 'Verbundene Sammlungen mit anzeigen (gemeinsame Ansicht)' }))),
    h('section', { class: 'card-section' },
      h('h2', { text: 'Ausgaben' }),
      h('p', { class: 'muted small', text: 'Trage ein, was du für Karten ausgegeben hast – Booster, Displays, Einzelkarten, Zubehör.' }),
      h('a', { class: 'btn', href: '#/ausgaben', text: '💶 Ausgaben ansehen' })),
    h('section', { class: 'card-section' },
      h('h2', { text: 'Sammlung als Liste exportieren' }),
      h('p', { class: 'muted small', text: 'Alle gesammelten Karten (inkl. Standardländer) als Liste – zum Deckbauen in anderen Apps oder Webseiten. Englische Kartennamen, damit jede Seite sie erkennt.' }),
      h('div', { class: 'row wrap' }, listFormat, listScope),
      h('div', { class: 'row wrap' }, fileList, copyList)),
    h('section', { class: 'card-section' },
      h('h2', { text: 'Aktualisierung' }),
      h('label', { class: 'check' }, autoBox, h('span', { text: 'Wöchentlich automatisch aktualisieren (neue Sets mit Bildern, Bannlisten, Legalitäten, Preise)' })),
      updInfo, updProgress, h('div', { class: 'row wrap' }, updBtn)),
    h('section', { class: 'card-section' },
      h('h2', { text: 'Anzeige' }),
      h('p', { class: 'muted small', text: 'Karten werden auf Deutsch gespeichert und angezeigt – Englisch nur, wenn es keine deutsche Version gibt.' }),
      radioGroup('startMode', 'Beim Öffnen der App', [
        { value: 'sets', label: 'Sets-Modus' },
        { value: 'cards', label: 'Karten-Modus' },
      ], s.startMode, (v) => repo.updateSettings({ startMode: v })),
      radioGroup('imageMode', 'Bild bei gesammelten Karten', [
        { value: 'best', label: 'Seltenste eigene Variante zeigen (z. B. Foil, Full Art)' },
        { value: 'standard', label: 'Immer die Standardversion zeigen' },
      ], s.imageMode, (v) => repo.updateSettings({ imageMode: v })),
      radioGroup('missingStyle', 'Fehlende Karten', [
        { value: 'grey', label: 'Bild ausgegraut anzeigen' },
        { value: 'placeholder', label: 'Nur Platzhalter mit Name' },
      ], s.missingStyle, (v) => repo.updateSettings({ missingStyle: v })),
      h('label', { class: 'field' }, h('span', { text: 'Booster pro Tag (Ziel)' }), goal)),
    h('section', { class: 'card-section' },
      h('h2', { text: 'Angezeigte Set-Typen' }),
      h('div', { class: 'checks' }, typeBoxes)),
    h('section', { class: 'card-section' },
      h('h2', { text: 'Sicherung' }),
      h('p', { class: 'muted', text: 'Deine Sammlung liegt nur auf diesem Gerät. Exportiere regelmäßig eine Sicherung.' }),
      h('div', { class: 'row wrap' }, exportBtn),
      h('div', { class: 'row wrap' }, importMode, importBtn, fileInput)),
    h('section', { class: 'card-section' },
      h('h2', { text: 'Speicher & Datenschutz' }),
      storageInfo,
      h('div', { class: 'row wrap' }, persistBtn, clearCacheBtn, wipeBtn),
      h('p', { class: 'muted small', text: 'Keine Konten, kein Tracking, keine Werbung. Die App spricht nur mit api.scryfall.com (Kartendaten) und lädt Bilder von cards.scryfall.io / svgs.scryfall.io.' })),
    h('section', { class: 'card-section' },
      h('h2', { text: 'Über' }),
      h('p', { class: 'small', text: `MTG Sammlung ${APP_VERSION}` }),
      h('p', { class: 'muted small', text: 'Inoffizielle Fan-App, nicht von Wizards of the Coast unterstützt oder genehmigt. Magic: The Gathering, Kartenbilder und -texte ™ & © Wizards of the Coast. Kartendaten und Bilder bereitgestellt von Scryfall.' }),
      h('a', { class: 'small', href: 'https://scryfall.com/docs/api', text: 'Scryfall API' })),
  );
  renderStorage();
  return () => { live.destroy(); };
}


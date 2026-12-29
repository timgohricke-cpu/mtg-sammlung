// Detailansicht einer Karte (Bottom-Sheet): großes Bild, Regeltext, alle Varianten mit Zählern, gruppiert nach Set.
import { h, clear, formatPrice, append } from '../dom.js';
import { openOverlay, toast } from './overlay.js';
import { listVariants } from '../../core/variants.js';
import { localized, keywordLabel } from '../../core/i18n.js';
import { manaCost } from './symbols.js';
import { BASIC_LANDS, MAX_BASICS } from '../../core/basics.js';
import { openExpenseDialog } from './expenseDialog.js';
import { clampInt } from '../../core/security.js';

function mergePrints(...lists) {
  const map = new Map();
  for (const list of lists) for (const p of list || []) if (!map.has(p.id) || p.isStandard !== undefined) map.set(p.id, p);
  return [...map.values()];
}

export function openCardSheet(ctx, { group, contextSet = null }) {
  const { repo } = ctx;
  const lang = repo.settings.cardLanguage || 'de';
  const L = localized(group.standard, lang);
  let prints = mergePrints(group.prints);
  let selected = null; // { print, finish }

  return openOverlay({
    kind: 'sheet',
    label: L.name,
    async build(panel, api) {
      const bigImg = h('img', { class: 'sheet-img', alt: L.name, referrerpolicy: 'no-referrer' });
      const imgWrap = h('div', { class: 'sheet-img-wrap' }, bigImg);
      const sections = h('div', { class: 'sheet-sections' });
      const credit = h('p', { class: 'credit' });
      const std = group.standard;

      const loadAllBtn = h('button', { class: 'btn', type: 'button', text: 'Alle Drucke dieser Karte laden' });
      loadAllBtn.addEventListener('click', async () => {
        if (!std.oracleId) return;
        loadAllBtn.disabled = true; loadAllBtn.textContent = 'Lädt…';
        try {
          prints = mergePrints(prints, await repo.loadAllPrintsOf(std.oracleId));
          renderSections();
          loadAllBtn.textContent = 'Alle Drucke geladen';
        } catch (err) {
          toast(err.message || 'Laden fehlgeschlagen', { type: 'error' });
          loadAllBtn.disabled = false; loadAllBtn.textContent = 'Erneut versuchen';
        }
      });

      // Standardland: Anzahl unabhängig vom Set
      const basic = BASIC_LANDS.find((b) => b.key === std.name);
      let basicBox = null;
      if (basic && !group.basicPrint) { // Set-Kachel eines Standardlands zählt den Druck, nicht die allgemeine Anzahl
        const input = h('input', { class: 'input input-narrow', type: 'number', min: '0', max: String(MAX_BASICS), inputmode: 'numeric', value: String(repo.basics[basic.key] || 0), 'aria-label': `Anzahl ${basic.de}` });
        const set = async (n) => { input.value = String(await repo.setBasic(basic.key, clampInt(n, 0, MAX_BASICS))); if (selected) showVariant(selected.print, selected.finish); };
        input.addEventListener('change', () => set(input.value));
        const others = repo.linked.filter((p) => (p.basics[basic.key] || 0) > 0).map((p) => `${p.name}: ${p.basics[basic.key]}×`);
        basicBox = h('div', { class: 'basic-box' },
          h('strong', { text: `Standardland ${basic.de} – Anzahl gilt für alle Sets` }),
          h('div', { class: 'stepper' },
            h('button', { class: 'btn btn-icon', type: 'button', 'aria-label': `${basic.de} weniger`, text: '−', on: { click: () => set(Number(input.value) - 1) } }),
            input,
            h('button', { class: 'btn btn-icon btn-primary', type: 'button', 'aria-label': `${basic.de} mehr`, text: '+', on: { click: () => set(Number(input.value) + 1) } })),
          others.length ? h('span', { class: 'linked-count', text: '👥 ' + others.join(', ') }) : null);
      }

      append(panel, [
        h('div', { class: 'sheet-head' },
          h('h2', { class: 'sheet-title', text: L.name }),
          h('button', { class: 'btn btn-icon', type: 'button', 'aria-label': 'Schließen', text: '✕', on: { click: () => api.close() } })),
        h('div', { class: 'sheet-body' },
          imgWrap,
          h('div', { class: 'sheet-info' },
            h('p', { class: 'type-line' }, manaCost(std.manaCost), h('span', { text: L.typeLine })),
            h('p', { class: 'oracle', text: L.text }),
            (std.keywords && std.keywords.length)
              ? h('p', { class: 'keywords' }, std.keywords.map((k) => h('span', { class: 'chip chip-small static', text: keywordLabel(k, lang) })))
              : null,
            L.isGerman && (std.oracleText || std.name !== L.name)
              ? h('details', { class: 'english' }, h('summary', { text: 'Englischer Originaltext' }),
                h('p', { class: 'small', text: `${std.name} — ${std.typeLine || ''}` }),
                h('p', { class: 'oracle small', text: std.oracleText || '' }))
              : (lang === 'de' ? h('p', { class: 'muted small', text: 'Keine deutsche Version vorhanden – englischer Text.' }) : null),
            h('p', { class: 'hint', text: 'Varianten (Foil, Showcase, Full Art …) zählen nicht extra zur Vervollständigung. Hast du die Karte in einem Set, ist sie in allen Sets mit identischem Regeltext abgehakt.' }),
            credit)),
        basicBox,
        sections,
        h('div', { class: 'sheet-actions' }, group.basicPrint ? null : loadAllBtn,
          h('button', { class: 'btn', type: 'button', text: '💶 Kauf eintragen', on: { click: () => openExpenseDialog(ctx, { category: 'single', set: contextSet || std.set, note: L.name, cents: selected ? Math.round(((selected.finish === 'nonfoil' ? selected.print.prices.eur : selected.finish === 'foil' ? selected.print.prices.eurFoil : selected.print.prices.eurEtched) || 0) * 100) || undefined : undefined }) } }),
          std.scryfallUri ? h('a', { class: 'btn btn-link', href: std.scryfallUri, text: 'Auf Scryfall ansehen' }) : null),
      ]);

      function showVariant(print, finish) {
        selected = { print, finish };
        const img = localized(print, lang).img;
        const src = img ? img.n : null;
        if (src) bigImg.setAttribute('src', src); else bigImg.removeAttribute('src');
        bigImg.alt = `${localized(print, lang).name} (${print.set.toUpperCase()} #${print.cn})`;
        const owned = repo.collection.count(print.id, finish) > 0 || repo.linkedCountsFor(print.id).some((o) => (o.counts[finish] || 0) > 0)
          || (basic && ((repo.basics[basic.key] || 0) > 0));
        imgWrap.classList.toggle('missing', !owned);
        imgWrap.classList.toggle('foil', owned && finish !== 'nonfoil');
        credit.textContent = `${print.artist ? 'Illustration: ' + print.artist + ' · ' : ''}™ & © Wizards of the Coast · Daten: Scryfall`;
      }

      function stepper(v, onChange) {
        const count = repo.collection.count(v.print.id, v.finish);
        const out = h('output', { class: 'count', text: String(count), 'aria-live': 'polite' });
        const minus = h('button', { class: 'btn btn-icon', type: 'button', 'aria-label': `${v.label} entfernen`, text: '−', disabled: count === 0 });
        const plus = h('button', { class: 'btn btn-icon btn-primary', type: 'button', 'aria-label': `${v.label} hinzufügen`, text: '+' });
        const change = async (delta) => {
          minus.disabled = plus.disabled = true;
          try { await repo.addCopy(v.print, v.finish, delta); } catch (err) { toast(err.message, { type: 'error' }); }
          onChange();
        };
        minus.addEventListener('click', () => change(-1));
        plus.addEventListener('click', () => change(1));
        return h('div', { class: 'stepper' }, minus, out, plus);
      }

      function renderSections() {
        clear(sections);
        const bySet = new Map();
        for (const p of prints) { if (!bySet.has(p.set)) bySet.set(p.set, []); bySet.get(p.set).push(p); }
        const order = [...bySet.keys()].sort((a, b) => {
          if (a === contextSet) return -1; if (b === contextSet) return 1;
          return (bySet.get(b)[0].released || '').localeCompare(bySet.get(a)[0].released || '');
        });
        for (const code of order) {
          const list = bySet.get(code);
          const variants = listVariants(list);
          const ownedHere = list.some((p) => ['nonfoil', 'foil', 'etched'].some((f) => repo.collection.count(p.id, f) > 0) || repo.linkedCountsFor(p.id).length > 0);
          const rows = variants.map((v) => {
            const mine = repo.collection.count(v.print.id, v.finish);
            const others = repo.linkedCountsFor(v.print.id).filter((o) => (o.counts[v.finish] || 0) > 0);
            const owned = mine > 0 || others.length > 0;
            const img = localized(v.print, lang).img;
            const finishTag = v.finish === 'nonfoil' ? 'Normal' : v.finish === 'etched' ? 'Etched' : 'Holo';
            const thumb = h('button', { class: ['thumb', owned ? 'owned' : 'missing', v.finish !== 'nonfoil' && 'foil'], type: 'button', 'aria-label': `${v.label}${v.tags.length ? ' ' + v.tags.join(' ') : ''} ansehen` },
              img ? h('img', { src: img.n || img.s, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : h('span', { text: '?' }),
              owned ? null : h('div', { class: 'veil', 'aria-hidden': 'true' }),
              h('span', { class: ['finish-label', `fl-${v.finish}`], text: finishTag }));
            thumb.addEventListener('click', () => showVariant(v.print, v.finish));
            return h('div', { class: ['variant-card', owned && 'owned', v.isStandardVariant && 'standard'] },
              thumb,
              h('div', { class: 'variant-info' },
                h('strong', { text: v.isStandardVariant ? `${v.label} · Standard` : [v.tags[0], v.label].filter(Boolean).join(' · ') }),
                h('span', { class: 'tags', text: [...v.tags.slice(v.isStandardVariant ? 0 : 1), `#${v.print.cn}`, lang === 'de' && !v.print.de ? 'nur Englisch' : null].filter(Boolean).join(' · ') }),
                h('span', { class: 'price', text: formatPrice(v.price) }),
                others.length ? h('span', { class: 'linked-count', text: '👥 ' + others.map((o) => `${o.name}: ${o.counts[v.finish]}×`).join(', ') }) : null),
              stepper(v, () => { renderSections(); if (selected) showVariant(selected.print, selected.finish); }));
          });
          sections.append(h('section', { class: 'set-section' },
            h('h3', { class: 'set-section-title' },
              h('span', { text: `${list[0].setName || code.toUpperCase()} (${code.toUpperCase()})` }),
              ownedHere ? h('span', { class: 'badge badge-ok', text: '✓ hier' }) : null),
            h('div', { class: 'variant-grid' }, rows)));
        }
      }

      // Erst mit vorhandenen Daten anzeigen, dann aus dem Cache um andere Sets ergänzen.
      showVariant(std, std.finishes && std.finishes.includes('nonfoil') ? 'nonfoil' : (std.finishes || ['nonfoil'])[0]);
      const best = repo.collection.bestOwned(group.identity, contextSet);
      renderSections();
      try {
        prints = mergePrints(prints, await repo.printsForIdentity(group.identity));
        renderSections();
        const bp = best && prints.find((p) => p.id === best.entry.id);
        if (bp) showVariant(bp, best.finish);
      } catch { /* Cache nicht verfügbar – Anzeige bleibt beim aktuellen Set */ }
    },
  });
}

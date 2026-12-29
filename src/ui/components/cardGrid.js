// Kartenraster mit stückweisem Nachladen (für Listen mit tausenden Karten) und gezielter Aktualisierung einzelner Kacheln.
import { h, clear } from '../dom.js';
import { LIMITS } from '../../config.js';
import { localized, smallImage } from '../../core/i18n.js';
import { printOwnership } from '../../core/filters.js';

/** Berechnet, wie eine Kachel aussehen soll. Reine Funktion – wird auch in den Tests geprüft. */
export function tileState(group, collection, settings, contextSet = null, own = null) {
  const lang = settings.cardLanguage || 'de';
  if (group.basicPrint) return printTileState(group, collection, settings, own, lang);
  const owned = collection.ownsIdentity(group.identity);
  const best = owned ? collection.bestOwned(group.identity, contextSet) : null;
  const anyBest = owned && !best ? collection.bestOwned(group.identity) : best;
  let img = smallImage(group.standard, lang);
  let finish = null;
  if (owned && settings.imageMode === 'best' && best) {
    const p = group.prints.find((x) => x.id === best.entry.id);
    const entryImg = lang === 'de' ? (best.entry.imgDe || best.entry.img) : best.entry.img;
    img = (p ? smallImage(p, lang) : entryImg) || img;
    finish = best.finish;
  }
  const slot = collection.identityIndex().get(group.identity);
  return {
    name: localized(group.standard, lang).name,
    owned,
    ownedElsewhere: owned && contextSet !== null && !best,
    elsewhereSet: owned && contextSet !== null && !best && anyBest ? anyBest.entry.set : null,
    copies: slot ? slot.total : 0,
    special: collection.ownsSpecial(group.identity),
    foil: finish === 'foil' || finish === 'etched',
    img,
    placeholder: !owned && settings.missingStyle === 'placeholder',
    // Nur in einer verbundenen Sammlung vorhanden (nicht bei mir)
    shared: !!(own && owned && !own.ownsIdentity(group.identity)),
  };
}

/** Standardland im Set: zählt genau diesen Druck (Full Art usw. als eigene Kachel). */
function printTileState(group, collection, settings, own, lang) {
  const p = group.standard;
  const o = printOwnership(group, collection);
  const mine = own ? printOwnership(group, own) : o;
  return {
    name: localized(p, lang).name, owned: o.owned, ownedElsewhere: false, elsewhereSet: null, copies: o.copies, special: false,
    foil: o.foilOnly, img: smallImage(p, lang), placeholder: !o.owned && settings.missingStyle === 'placeholder',
    shared: !!(own && o.owned && !mine.owned), tag: o.tag,
  };
}

export function renderTile(group, state, onOpen, onLongPress = null) {
  const name = state.name || group.name;
  const label = `${name}${state.owned ? ', gesammelt' : ', fehlt'}${state.illegal ? ', ' + state.illegal : ''}`;
  const tile = h('button', {
    class: ['tile', state.owned ? 'owned' : 'missing', state.foil && 'foil', state.placeholder && 'placeholder', state.illegal && 'illegal'],
    type: 'button', 'aria-label': state.tag ? `${label}, ${state.tag}` : label, dataset: { identity: group.identity },
  });
  if (state.placeholder || !state.img) {
    tile.append(h('div', { class: 'tile-placeholder' },
      h('span', { class: 'ph-name', text: name }),
      h('span', { class: 'ph-meta', text: `${group.set.toUpperCase()} #${group.cn}` })));
  } else {
    tile.append(h('img', { src: state.img, alt: name, loading: 'lazy', decoding: 'async', width: '146', height: '204', referrerpolicy: 'no-referrer' }));
    if (!state.owned) tile.append(h('div', { class: 'veil', 'aria-hidden': 'true' }));
  }
  if (state.illegal) tile.append(h('div', { class: 'illegal-overlay', text: state.illegal }));
  const badges = h('div', { class: 'badges' });
  if (state.owned) badges.append(h('span', { class: 'badge badge-ok', text: `${state.copies}×`, title: `${state.copies} Exemplare (alle Varianten)` }));
  if (state.deckQty) badges.append(h('span', { class: 'badge badge-deck', text: `im Deck ${state.deckQty}` }));
  if (state.shared) badges.append(h('span', { class: 'badge badge-shared', text: '👥', title: 'In einer verbundenen Sammlung' }));
  if (state.special) badges.append(h('span', { class: 'badge badge-special', text: '★', title: 'Besondere Variante vorhanden' }));
  if (state.tag) badges.append(h('span', { class: 'badge badge-tag', text: state.tag }));
  if (state.elsewhereSet) badges.append(h('span', { class: 'badge badge-else', text: state.elsewhereSet.toUpperCase(), title: 'In anderem Set gesammelt' }));
  tile.append(badges);
  // Lang drücken (oder Rechtsklick) = Details, auch wenn Antippen gerade "+1" bedeutet.
  let timer = null;
  let longFired = false;
  if (onLongPress) {
    const cancel = () => { clearTimeout(timer); timer = null; };
    tile.addEventListener('pointerdown', () => { longFired = false; cancel(); timer = setTimeout(() => { longFired = true; onLongPress(group); }, 450); });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) tile.addEventListener(ev, cancel);
    tile.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!longFired) onLongPress(group); longFired = true; });
  }
  tile.addEventListener('click', () => { if (longFired) { longFired = false; return; } onOpen(group); });
  return tile;
}

/**
 * @param {object} o
 * @param {Array} o.groups  bereits gefilterte, sortierte Gruppen
 * @param {Function} o.stateOf  (group) => tileState
 * @param {Function} o.onOpen
 */
export function cardGrid({ groups, stateOf, onOpen, onLongPress = null }) {
  const grid = h('div', { class: 'grid', role: 'list' });
  const sentinel = h('div', { class: 'sentinel', 'aria-hidden': 'true' });
  const wrap = h('div', { class: 'grid-wrap' }, grid, sentinel);
  const tiles = new Map();
  let rendered = 0;
  let observer = null;

  function renderMore() {
    const end = Math.min(groups.length, rendered + LIMITS.gridChunk);
    const frag = document.createDocumentFragment();
    for (let i = rendered; i < end; i++) {
      const g = groups[i];
      const t = renderTile(g, stateOf(g), onOpen, onLongPress);
      t.setAttribute('role', 'listitem');
      const entry = { tile: t, group: g };
      if (!tiles.has(g.identity)) tiles.set(g.identity, []);
      tiles.get(g.identity).push(entry); // eine Identität kann mehrere Kacheln haben (Standardländer je Druck)
      frag.append(t);
    }
    grid.append(frag);
    rendered = end;
    if (rendered >= groups.length && observer) observer.disconnect();
  }

  if (groups.length === 0) {
    grid.append(h('p', { class: 'empty', text: 'Keine Karten für diese Auswahl.' }));
  } else {
    renderMore();
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) renderMore(); }, { rootMargin: '800px' });
      observer.observe(sentinel);
    } else {
      while (rendered < groups.length) renderMore();
    }
  }

  return {
    el: wrap,
    /** Aktualisiert eine Kachel (oder alle, wenn identity null ist), ohne die Liste neu aufzubauen. */
    update(identity = null) {
      const targets = identity ? (tiles.get(identity) || []) : [...tiles.values()].flat();
      for (const t of targets) {
        const fresh = renderTile(t.group, stateOf(t.group), onOpen, onLongPress);
        fresh.setAttribute('role', 'listitem');
        t.tile.replaceWith(fresh);
        t.tile = fresh;
      }
    },
    get renderedCount() { return rendered; },
    renderAll() { while (rendered < groups.length) renderMore(); },
    destroy() { if (observer) observer.disconnect(); clear(grid); },
  };
}

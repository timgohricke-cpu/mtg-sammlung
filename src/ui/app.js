// App-Hülle: Kopfzeile, Navigation, Router. Neue Ansichten werden über registerRoute() eingehängt.
import { h, clear, fill } from './dom.js';
import { confirmDialog, toast, closeAllOverlays } from './components/overlay.js';
import { openCardSheet } from './components/cardSheet.js';
import * as setsView from './views/setsView.js';
import * as setView from './views/setView.js';
import * as cardsView from './views/cardsView.js';
import * as packView from './views/packView.js';
import * as settingsView from './views/settingsView.js';
import * as decksView from './views/decksView.js';
import * as deckView from './views/deckView.js';
import * as playView from './views/playView.js';
import * as expensesView from './views/expensesView.js';
import * as joinView from './views/joinView.js';
import { createInstaller } from './install.js';

const routes = [];

/** Registriert eine Ansicht. pattern: RegExp mit benannten Gruppen; view: Modul mit mount(container, ctx, params). */
export function registerRoute({ pattern, view, nav }) {
  routes.push({ pattern, view, nav });
}

registerRoute({ pattern: /^#\/sets$/, view: setsView, nav: 'sets' });
registerRoute({ pattern: /^#\/set\/(?<code>[a-z0-9]{2,8})$/, view: setView, nav: 'sets' });
registerRoute({ pattern: /^#\/cards$/, view: cardsView, nav: 'cards' });
registerRoute({ pattern: /^#\/pack$/, view: packView, nav: 'pack' });
registerRoute({ pattern: /^#\/settings$/, view: settingsView, nav: 'settings' });
registerRoute({ pattern: /^#\/decks$/, view: decksView, nav: 'decks' });
registerRoute({ pattern: /^#\/ausgaben$/, view: expensesView, nav: 'sets' });
registerRoute({ pattern: /^#\/verbinden\/(?<code>[A-Za-z0-9-]{16,24})(?:\/(?<ref>[a-z0-9]{10,40})\/(?<key>[A-Za-z0-9._-]{20,600}))?$/, view: joinView, nav: 'settings' });
registerRoute({ pattern: /^#\/deck\/(?<id>d-[0-9a-z-]{6,40})$/, view: deckView, nav: 'decks' });
registerRoute({ pattern: /^#\/play\/(?<id>d-[0-9a-z-]{6,40})$/, view: playView, nav: 'decks' });

export const NAV_ITEMS = [
  { key: 'sets', href: '#/sets', label: 'Sets', icon: '▦' },
  { key: 'cards', href: '#/cards', label: 'Karten', icon: '◫' },
  { key: 'decks', href: '#/decks', label: 'Decks', icon: '❖' },
  { key: 'pack', href: '#/pack', label: 'Booster', icon: '✦' },
  { key: 'settings', href: '#/settings', label: 'Mehr', icon: '⚙' },
];

/** Alte Adressen, die auf neue umgeleitet werden (z. B. Lesezeichen aus Version 1.0). */
const ALIASES = { '#/all': '#/cards' };

export function matchRoute(hash) {
  for (const r of routes) {
    const m = r.pattern.exec(hash);
    if (m) return { route: r, params: { ...(m.groups || {}) } };
  }
  return null;
}

export function createApp({ root, repo, win = window, installer = createInstaller(win), sync = repo.sync || null }) {
  const title = h('h1', { class: 'app-title', text: 'MTG Sammlung' });
  const back = h('a', { class: 'back', href: '#/sets', 'aria-label': 'Zurück', text: '‹' });
  back.hidden = true;
  const main = h('main', { id: 'main', tabindex: '-1' });
  const nav = h('nav', { class: 'bottom-nav', 'aria-label': 'Hauptnavigation' },
    NAV_ITEMS.map((n) => h('a', { href: n.href, dataset: { key: n.key } },
      h('span', { class: 'nav-icon', 'aria-hidden': 'true', text: n.icon }), h('span', { text: n.label }))));
  const actions = h('div', { class: 'header-actions' });
  fill(root, h('header', { class: 'app-header' }, back, title, actions), main, nav);

  let cleanup = null;

  const ctx = {
    repo,
    bus: repo.bus,
    toast,
    installer,
    sync,
    win,
    /** Knöpfe oben rechts in der Kopfzeile (z. B. Filter). Werden bei jedem Ansichtswechsel geleert. */
    setActions(...els) { fill(actions, ...els); },
    confirm: confirmDialog,
    navigate: (hash) => { if (win.location.hash === hash) render(); else win.location.hash = hash; },
    setTitle(text, backHref = null) {
      title.textContent = text;
      win.document.title = `${text} · MTG Sammlung`;
      back.hidden = !backHref;
      if (backHref) back.setAttribute('href', backHref);
    },
    openCard: (group, contextSet) => openCardSheet(ctx, { group, contextSet }),
  };

  function render() {
    const start = repo.settings.startMode === 'cards' ? '#/cards' : '#/sets';
    const raw = win.location.hash;
    if (!raw || raw === '#' || raw === '#/') {
      // Startmodus aus den Einstellungen (ohne zusätzlichen Verlaufseintrag)
      win.history.replaceState(null, '', start);
      return show(matchRoute(start));
    }
    if (ALIASES[raw]) { win.location.hash = ALIASES[raw]; return; }
    const match = matchRoute(raw);
    if (!match) { win.location.hash = '#/sets'; return; }
    return show(match);
  }

  function show(match) {
    closeAllOverlays();
    if (cleanup) { try { cleanup(); } catch (err) { console.error(err); } }
    clear(main);
    clear(actions);
    main.className = '';
    for (const a of nav.querySelectorAll('a')) {
      const active = a.dataset.key === match.route.nav;
      a.classList.toggle('active', active);
      if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
    cleanup = match.route.view.mount(main, ctx, match.params) || null;
    win.scrollTo?.(0, 0);
  }

  win.addEventListener('hashchange', render);
  render();
  return { ctx, render };
}

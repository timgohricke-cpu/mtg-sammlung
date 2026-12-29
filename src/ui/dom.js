// Sicherer DOM-Baukasten. Es wird NIE innerHTML verwendet: Texte landen als textContent im DOM,
// Bild-URLs und Links werden gegen Allowlists geprüft. So können Daten aus der API kein HTML/Script einschleusen.
import { safeImageUrl, isAllowedUrl } from '../core/security.js';

const LOCAL_ASSET = /^(?:\.\/)?icons\/[a-z0-9_-]+\.(?:svg|png)$/;
const LINK_HOSTS = ['scryfall.com'];

/** Prüft Bildquellen: nur erlaubte Hosts oder eigene Icons. */
export function safeSrc(src) {
  if (typeof src !== 'string') return null;
  if (LOCAL_ASSET.test(src)) return src;
  return safeImageUrl(src);
}

/** Prüft Links: nur interne Hash-Routen oder erlaubte HTTPS-Hosts. */
export function safeHref(href) {
  if (typeof href !== 'string') return null;
  if (/^#\/[a-z0-9/_-]*$/i.test(href)) return href;
  return isAllowedUrl(href, LINK_HOSTS) ? href : null;
}

/**
 * h('div', { class: 'x', text: 'Hallo', on: { click: fn } }, kind1, kind2)
 * Unterstützte Attribute: class, text, on, dataset, style (Objekt), src, href, sowie einfache Attribute.
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    switch (key) {
      case 'class': el.className = Array.isArray(value) ? value.filter(Boolean).join(' ') : value; break;
      case 'text': el.textContent = String(value); break;
      case 'on': for (const [ev, fn] of Object.entries(value)) el.addEventListener(ev, fn); break;
      case 'dataset': for (const [k, v] of Object.entries(value)) el.dataset[k] = String(v); break;
      case 'style': for (const [k, v] of Object.entries(value)) el.style.setProperty(k, String(v)); break;
      case 'src': { const s = safeSrc(value); if (s) el.setAttribute('src', s); break; }
      case 'href': {
        const s = safeHref(value);
        if (s) {
          el.setAttribute('href', s);
          if (s.startsWith('https:')) { el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); }
        }
        break;
      }
      default:
        if (/^on/i.test(key)) throw new Error('Inline-Eventhandler sind verboten: ' + key);
        if (key === 'innerHTML' || key === 'srcdoc') throw new Error('Verbotenes Attribut: ' + key);
        el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

/** Sichere CSS-url(...) für erlaubte Bild-URLs (für Hintergrundbilder per CSS-Variable), sonst null. */
export function cssUrl(src) {
  const safe = safeSrc(src);
  if (!safe || /["'()\\\s<>]/.test(safe)) return null;
  return `url("${safe}")`;
}

/** Leert ein Element und füllt es neu (null/false-Kinder werden ignoriert). */
export function fill(el, ...children) {
  return append(clear(el), children);
}

/** Betrag in Euro, z. B. "1.234,56 €". */
const formatters = new Map();
/** Intl-Formatierer sind teuer anzulegen – einmal pro Währung. */
function currencyFormat(currency) {
  if (!formatters.has(currency)) formatters.set(currency, new Intl.NumberFormat('de-DE', { style: 'currency', currency }));
  return formatters.get(currency);
}

export function formatEuro(value) {
  return currencyFormat('EUR').format(Number(value) || 0);
}

export function formatPrice(price) {
  if (!price) return '–';
  return currencyFormat(price.currency).format(price.value);
}

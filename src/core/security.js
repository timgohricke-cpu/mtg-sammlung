// Sicherheitsfunktionen. Kein DOM, keine Netzwerkzugriffe – dadurch vollständig testbar.
import { ALLOWED_API_HOSTS, ALLOWED_IMAGE_HOSTS, LIMITS } from '../config.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SET_CODE_RE = /^[a-z0-9]{2,8}$/;
const COLLECTOR_NO_RE = /^[0-9a-z★†\-*]{1,12}$/i;

/** Prüft, ob eine URL HTTPS ist und auf einen erlaubten Host zeigt. */
export function isAllowedUrl(url, hosts) {
  if (typeof url !== 'string' || url.length > 2048) return false;
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;
  return hosts.includes(parsed.hostname);
}

export const isAllowedApiUrl = (url) => isAllowedUrl(url, ALLOWED_API_HOSTS);
export const isAllowedImageUrl = (url) => isAllowedUrl(url, ALLOWED_IMAGE_HOSTS);

/** Gibt die URL zurück, wenn sie ein erlaubtes Bild ist, sonst null. */
export function safeImageUrl(url) {
  return isAllowedImageUrl(url) ? url : null;
}

/** JSON.parse, das Prototype-Pollution-Schlüssel verwirft. */
export function safeJsonParse(text) {
  if (typeof text !== 'string') throw new TypeError('JSON-Text erwartet');
  return JSON.parse(text, (key, value) => (FORBIDDEN_KEYS.has(key) ? undefined : value));
}

export const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);
export const isSetCode = (v) => typeof v === 'string' && SET_CODE_RE.test(v);
export const isCollectorNumber = (v) => typeof v === 'string' && COLLECTOR_NO_RE.test(v);

/** Bereinigt eine Sucheingabe: Länge begrenzen, Steuerzeichen entfernen, Leerraum vereinheitlichen. */
export function sanitizeSearch(input) {
  if (typeof input !== 'string') return '';
  return input
    .normalize('NFC')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f​-‏‪-‮]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, LIMITS.maxSearchLength);
}

/** Begrenzt eine Zahl auf eine ganze Zahl im Bereich. */
export function clampInt(value, min, max) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

/** Kurzer Text sicher begrenzen (für Daten aus der API). */
export function safeText(value, max = 2000) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

/** SHA-256 als Hex-String (Browser und Node ≥ 19). */
export async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Prüft, ob die Seite in einem fremden Frame läuft (Clickjacking-Schutz). */
export function isFramed(win = globalThis.window) {
  try { return !!win && win.top !== win.self; } catch { return true; }
}

/** Einfacher Ratenbegrenzer: garantiert einen Mindestabstand zwischen Aufrufen, immer nur einer gleichzeitig. */
export function createRateLimiter(minDelayMs, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
  let last = -Infinity;
  let chain = Promise.resolve();
  return function schedule(task) {
    const run = chain.then(async () => {
      const wait = last + minDelayMs - now();
      if (wait > 0) await sleep(wait);
      last = now();
      return task();
    });
    chain = run.catch(() => {});
    return run;
  };
}

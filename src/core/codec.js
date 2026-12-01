// Kompaktes Speicher- und Paketformat. Ziel: wenig Speicher auf dem Handy.
//  • Kartentexte, Legalitäten, Farben usw. stehen EINMAL pro Karte (Oracle-Datensatz), nicht bei jedem Druck.
//  • Deutsch zuerst: Ist eine deutsche Version vorhanden, werden nur deutscher Name/Typ/Text und das deutsche Bild
//    gespeichert. Englischer Text/Bild nur, wenn es keine deutsche Version gibt. Der englische Name und die englische
//    Typzeile bleiben (kurz) erhalten – für Deck-Export, Filterlogik und Formatregeln.
//  • Bild-Links werden auf Zeitstempel + ID verkürzt und beim Lesen wieder zusammengesetzt.
// encode*/decode* sind verlustfrei für alles, was die App braucht; decode prüft jedes Feld (auch Paketdaten).
import { isUuid, isSetCode, safeText, safeImageUrl, clampInt } from './security.js';
import { DIGITAL_FORMATS } from './formats.js';

export const CODEC_VERSION = 1;

/** Feste Reihenfolge der Papierformate für die kompakte Legalitäts-Zeichenkette. */
export const LEG_ORDER = Object.freeze(['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'pauper', 'commander', 'paupercommander', 'duel', 'predh', 'oathbreaker', 'premodern', 'oldschool']);
const LEG_CHAR = { legal: 'L', not_legal: 'N', banned: 'B', restricted: 'R' };
const CHAR_LEG = { L: 'legal', N: 'not_legal', B: 'banned', R: 'restricted' };
const RARITY_CHAR = { common: 'c', uncommon: 'u', rare: 'r', mythic: 'm', special: 's', bonus: 'b' };
const CHAR_RARITY = Object.fromEntries(Object.entries(RARITY_CHAR).map(([k, v]) => [v, k]));
const FINISH_BITS = { nonfoil: 1, foil: 2, etched: 4 };

const IMG_RE = /^https:\/\/cards\.scryfall\.io\/(small|normal|large|png)\/(front|back)\/([0-9a-f])\/([0-9a-f])\/([0-9a-f-]{36})\.(?:jpg|png)\?(\d{1,12})$/;

// ---------------- Bilder ----------------

/** { s, n } → "f1234567" (Vorderseite, eigene ID) | "b1234:uuid" | { s, n } (unbekanntes Format, wird geprüft). */
export function encodeImage(img, ownId) {
  if (!img) return null;
  const a = IMG_RE.exec(img.s || '');
  const b = IMG_RE.exec(img.n || '');
  if (a && b && a[2] === b[2] && a[5] === b[5] && a[6] === b[6] && a[1] === 'small' && b[1] === 'normal') {
    return `${a[2][0]}${a[6]}${a[5] === ownId ? '' : ':' + a[5]}`;
  }
  const s = safeImageUrl(img.s);
  const n = safeImageUrl(img.n);
  return s || n ? { s: s || n, n: n || s } : null;
}

export function decodeImage(token, ownId) {
  if (!token) return null;
  if (typeof token === 'object') {
    const s = safeImageUrl(token.s);
    const n = safeImageUrl(token.n);
    return s || n ? { s: s || n, n: n || s } : null;
  }
  const m = /^([fb])(\d{1,12})(?::([0-9a-f-]{36}))?$/.exec(String(token));
  if (!m) return null;
  const id = m[3] || ownId;
  if (!isUuid(id)) return null;
  const face = m[1] === 'f' ? 'front' : 'back';
  const url = (size) => `https://cards.scryfall.io/${size}/${face}/${id[0]}/${id[1]}/${id}.jpg?${m[2]}`;
  return { s: url('small'), n: url('normal') };
}

// ---------------- Legalitäten ----------------

export function encodeLegalities(leg = {}) {
  const l = LEG_ORDER.map((f) => LEG_CHAR[leg[f]] || 'N').join('');
  const extra = {};
  for (const [f, v] of Object.entries(leg)) {
    if (!LEG_ORDER.includes(f) && !DIGITAL_FORMATS.has(f) && LEG_CHAR[v] && /^[a-z]{2,20}$/.test(f)) extra[f] = LEG_CHAR[v];
  }
  return Object.keys(extra).length ? [l, extra] : l;
}

export function decodeLegalities(code) {
  const out = {};
  const [l, extra] = Array.isArray(code) ? code : [code, null];
  const str = typeof l === 'string' ? l : '';
  LEG_ORDER.forEach((f, i) => { const v = CHAR_LEG[str[i]]; if (v) out[f] = v; });
  if (extra && typeof extra === 'object') {
    for (const [f, c] of Object.entries(extra).slice(0, 30)) if (/^[a-z]{2,20}$/.test(f) && CHAR_LEG[c]) out[f] = CHAR_LEG[c];
  }
  return out;
}

// ---------------- Deckbau-Merkmale (statt englischem Regeltext) ----------------

export function deckLimitFromText(text) {
  if (/A deck can have any number of cards named/i.test(text || '')) return 0; // 0 = beliebig viele
  const m = /A deck can have up to (\w+) cards named/i.exec(text || '');
  if (!m) return null;
  const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
  return words[m[1].toLowerCase()] || Number(m[1]) || null;
}

// ---------------- Oracle-Datensatz (einmal pro Karte) ----------------

/**
 * @param {object} p   schlanker Druck (Standarddruck der Karte, mit p.de falls vorhanden)
 * @param {object} [extra]  { sets, rel, sp } – Sets, frühestes Erscheinen, kodierter Standarddruck für Übersichten
 */
export function encodeOracle(p, extra = {}) {
  const de = p.de && (p.de.name || p.de.text) ? p.de : null;
  const rec = {
    identity: p.identity,
    o: p.oracleId || undefined,
    n: p.name,
    t: p.typeLine || undefined,
    m: p.manaCost || undefined,
    c: p.cmc || undefined,
    co: (p.colors || []).join('') || undefined,
    ci: (p.colorIdentity || []).join('') || undefined,
    k: p.keywords && p.keywords.length ? p.keywords : undefined,
    pw: p.power || undefined,
    tg: p.toughness || undefined,
    pm: (p.producedMana || []).join('') || undefined,
    l: encodeLegalities(p.legalities),
    ly: p.layout && p.layout !== 'normal' ? p.layout : undefined,
    dn: de ? de.name || undefined : undefined,
    dt: de ? de.typeLine || undefined : undefined,
    dx: de ? de.text || undefined : undefined,
    x: !de && p.oracleText ? p.oracleText : undefined, // englischer Text nur ohne deutsche Version
    dl: deckLimitFromText(p.oracleText) ?? undefined,
    cc: /can be your commander/i.test(p.oracleText || '') ? 1 : undefined,
    sets: extra.sets || undefined,
    rel: extra.rel || undefined,
    sp: extra.sp || undefined,
  };
  return strip(rec);
}

const COLORS_RE = /^[WUBRGC]{0,6}$/;
const str = (v, max) => safeText(v, max);

/** Prüft und entpackt einen Oracle-Datensatz. null bei Unbrauchbarem. */
export function decodeOracle(r) {
  if (!r || typeof r !== 'object' || !/^id-[0-9a-f]{14}$/.test(String(r.identity))) return null;
  const cols = (v) => (typeof v === 'string' && COLORS_RE.test(v) ? v.split('') : []);
  return {
    identity: r.identity,
    oracleId: isUuid(r.o) ? r.o : null,
    name: str(r.n, 200),
    typeLine: str(r.t, 200),
    manaCost: str(r.m, 100),
    cmc: typeof r.c === 'number' && r.c >= 0 && r.c < 1e6 ? r.c : 0,
    colors: cols(r.co),
    colorIdentity: cols(r.ci),
    keywords: Array.isArray(r.k) ? r.k.filter((k) => typeof k === 'string').slice(0, 20).map((k) => k.slice(0, 40)) : [],
    power: str(r.pw, 6),
    toughness: str(r.tg, 6),
    producedMana: cols(r.pm),
    legalities: decodeLegalities(r.l),
    layout: str(r.ly, 30) || 'normal',
    deName: str(r.dn, 200),
    deTypeLine: str(r.dt, 200),
    deText: str(r.dx, 2000),
    enText: str(r.x, 2000),
    deckLimit: r.dl === undefined || r.dl === null ? null : clampInt(r.dl, 0, 99),
    canCommander: r.cc === 1,
    sets: Array.isArray(r.sets) ? r.sets.filter(isSetCode).slice(0, 400) : [],
    rel: /^\d{4}-\d{2}-\d{2}$/.test(String(r.rel)) ? r.rel : '',
    sp: r.sp && typeof r.sp === 'object' ? r.sp : null,
  };
}

// ---------------- Druck-Datensatz ----------------

export function encodePrint(p) {
  const finishes = (p.finishes || []).reduce((m, f) => m | (FINISH_BITS[f] || 0), 0);
  const de = p.de || null;
  const prices = p.prices || {};
  const pr = [prices.eur, prices.eurFoil, prices.eurEtched, prices.usd, prices.usdFoil, prices.usdEtched].map((v) => (typeof v === 'number' ? v : null));
  while (pr.length && pr[pr.length - 1] === null) pr.pop();
  const hasDeImg = !!(de && de.img);
  return strip({
    id: p.id,
    identity: p.identity,
    set: p.set,
    n: p.cn,
    r: RARITY_CHAR[p.rarity] || undefined,
    rel: p.released || undefined,
    f: finishes || undefined,
    fr: p.frame && p.frame !== '2015' ? p.frame : undefined,
    fe: p.frameEffects && p.frameEffects.length ? p.frameEffects : undefined,
    bc: p.borderColor && p.borderColor !== 'black' ? p.borderColor : undefined,
    fa: p.fullArt ? 1 : undefined,
    pr: p.promo ? 1 : undefined,
    pt: p.promoTypes && p.promoTypes.length ? p.promoTypes : undefined,
    tl: p.textless ? 1 : undefined,
    va: p.variation ? 1 : undefined,
    bo: p.booster ? 1 : undefined,
    a: p.artist || undefined,
    // Deutsches Bild, wenn vorhanden – sonst englisches
    i: hasDeImg ? undefined : encodeImage(p.img, p.id) || undefined,
    ib: hasDeImg ? undefined : encodeImage(p.imgBack, p.id) || undefined,
    di: hasDeImg ? encodeImage(de.img, null) : undefined,
    dib: hasDeImg && de.imgBack ? encodeImage(de.imgBack, null) : undefined,
    p: pr.length ? pr : undefined,
    x: p.isStandard ? 1 : undefined,
  });
}

const FRAME_RE = /^[0-9a-z_]{1,12}$/;
const strArr = (v, max) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && /^[a-z0-9_]{1,30}$/.test(x)).slice(0, max) : []);

/**
 * Druck + Oracle → schlanker Druck in genau der Form, die der Rest der App kennt (siehe core/model.js).
 * @param {object} r      kodierter Druck
 * @param {object} o      decodeOracle(...)
 * @param {object} [set]  { name, released }
 */
export function decodePrint(r, o, set = null) {
  if (!r || typeof r !== 'object' || !isUuid(r.id) || !isSetCode(r.set) || !o || o.identity !== r.identity) return null;
  const finishes = Object.entries(FINISH_BITS).filter(([, b]) => (clampInt(r.f, 0, 7) & b)).map(([k]) => k);
  const p = Array.isArray(r.p) ? r.p : [];
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e7 ? v : null);
  const deImg = decodeImage(r.di, null);
  const deBack = decodeImage(r.dib, null);
  const enImg = decodeImage(r.i, r.id);
  const enBack = decodeImage(r.ib, r.id);
  const hasDe = !!(o.deName || o.deText || deImg);
  const cn = str(r.n, 12);
  return {
    id: r.id,
    oracleId: o.oracleId,
    identity: o.identity,
    name: o.name,
    set: r.set,
    setName: set ? set.name : r.set.toUpperCase(),
    cn,
    rarity: CHAR_RARITY[r.r] || 'common',
    released: typeof r.rel === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.rel) ? r.rel : (set && set.released) || '',
    lang: 'en',
    colors: o.colors,
    colorIdentity: o.colorIdentity,
    typeLine: o.typeLine,
    cmc: o.cmc,
    manaCost: o.manaCost,
    oracleText: o.enText,
    finishes: finishes.length ? finishes : ['nonfoil'],
    frame: typeof r.fr === 'string' && FRAME_RE.test(r.fr) ? r.fr : '2015',
    frameEffects: strArr(r.fe, 10),
    borderColor: typeof r.bc === 'string' && FRAME_RE.test(r.bc) ? r.bc : 'black',
    fullArt: r.fa === 1,
    promo: r.pr === 1,
    promoTypes: strArr(r.pt, 15),
    textless: r.tl === 1,
    variation: r.va === 1,
    booster: r.bo === 1,
    layout: o.layout,
    keywords: o.keywords,
    power: o.power,
    toughness: o.toughness,
    producedMana: o.producedMana,
    legalities: o.legalities,
    deckLimit: o.deckLimit,
    canCommander: o.canCommander,
    artist: str(r.a, 120),
    img: enImg || deImg,
    imgBack: enBack || deBack,
    scryfallUri: `https://scryfall.com/card/${r.set}/${encodeURIComponent(cn)}`,
    prices: { eur: num(p[0]), eurFoil: num(p[1]), eurEtched: num(p[2]), usd: num(p[3]), usdFoil: num(p[4]), usdEtched: num(p[5]) },
    ...(hasDe ? { de: { name: o.deName, typeLine: o.deTypeLine, text: o.deText, img: deImg, imgBack: deBack } } : {}),
    isStandard: r.x === 1,
  };
}

/** Oracle-Datensatz → Zusammenfassung für die globale Ansicht (gleiche Form wie core/groups.js summarize). */
export function oracleToSummary(o, setsByCode = null) {
  if (!o || !o.sp) return null;
  const std = decodePrint(o.sp, o, setsByCode ? setsByCode.get(o.sp.set) : null);
  if (!std) return null;
  const eur = std.prices.eur ?? std.prices.usd;
  return {
    identity: o.identity, name: o.name, standard: std, sets: o.sets.length ? o.sets : [std.set],
    rarity: std.rarity, colors: o.colors, typeLine: o.typeLine, cmc: o.cmc, keywords: o.keywords,
    cn: std.cn, set: std.set, released: o.rel || std.released, price: eur ?? null, prints: [],
  };
}

function strip(obj) {
  for (const k of Object.keys(obj)) if (obj[k] === undefined) delete obj[k];
  return obj;
}

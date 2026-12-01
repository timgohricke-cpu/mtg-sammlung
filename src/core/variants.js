// Varianten: Was ist der Standarddruck einer Karte in einem Set, welche Varianten gibt es,
// und wie "selten/besonders" ist eine Variante? Reine Funktionen, keine Abhängigkeiten zum DOM.

export const FINISH_LABEL = Object.freeze({ nonfoil: 'Normal', foil: 'Holo (Foil)', etched: 'Etched Foil' });
export const FINISHES = Object.freeze(['nonfoil', 'foil', 'etched']);

const SPECIAL_FOILS = new Set([
  'galaxyfoil', 'surgefoil', 'textured', 'halofoil', 'gilded', 'confettifoil', 'raisedfoil',
  'stepandcompleat', 'oilslick', 'neonink', 'doublerainbow', 'rainbowfoil', 'silverfoil', 'fracturefoil',
  'manafoil', 'firstplacefoil', 'ripplefoil', 'singularityfoil', 'chocobotrackfoil', 'dragonscalefoil',
]);

/** Anzeige-Tags für einen Druck (ohne Finish). */
export function variantTags(print) {
  const tags = [];
  const fe = print.frameEffects || [];
  const pt = print.promoTypes || [];
  if (pt.includes('serialized')) tags.push('Serialisiert');
  if (print.borderColor === 'borderless') tags.push('Borderless');
  if (fe.includes('showcase')) tags.push('Showcase');
  if (fe.includes('extendedart')) tags.push('Extended Art');
  if (print.fullArt) tags.push('Full Art');
  if (isRetro(print)) tags.push('Retro-Rahmen');
  if (print.textless) tags.push('Textless');
  if (fe.includes('inverted')) tags.push('Inverted');
  if (pt.some((p) => SPECIAL_FOILS.has(p))) tags.push('Spezial-Foil');
  if (print.promo) tags.push('Promo');
  if (pt.includes('prerelease')) tags.push('Prerelease');
  if (print.variation) tags.push('Alternative Version');
  return tags;
}

function isRetro(print) {
  return (print.frame === '1993' || print.frame === '1997') && typeof print.released === 'string' && print.released >= '2020-01-01';
}

/** Punktwert, wie besonders ein Druck ist (ohne Finish). 0 = ganz normale Karte. */
export function printScore(print) {
  const fe = print.frameEffects || [];
  const pt = print.promoTypes || [];
  let s = 0;
  if (pt.includes('serialized')) s += 100;
  if (pt.some((p) => SPECIAL_FOILS.has(p))) s += 40;
  if (print.borderColor === 'borderless') s += 30;
  if (fe.includes('showcase')) s += 25;
  if (print.fullArt) s += 25;
  if (fe.includes('extendedart')) s += 20;
  if (print.textless) s += 20;
  if (isRetro(print)) s += 15;
  if (fe.includes('inverted')) s += 10;
  if (print.promo) s += 10;
  if (print.variation) s += 5;
  return s;
}

export function finishScore(finish) {
  return finish === 'etched' ? 25 : finish === 'foil' ? 15 : 0;
}

/** Gesamtwert einer konkreten Variante (Druck + Finish). */
export function variantScore(print, finish) {
  return printScore(print) + finishScore(finish);
}

/** Vergleich von Sammlernummern: "2" < "10" < "10a" < "★1". */
export function compareCollectorNumbers(a, b) {
  const na = parseInt(a, 10);
  const nb = parseInt(b, 10);
  const fa = Number.isFinite(na);
  const fb = Number.isFinite(nb);
  if (fa && fb && na !== nb) return na - nb;
  if (fa !== fb) return fa ? -1 : 1;
  return String(a).localeCompare(String(b), 'en', { numeric: true });
}

/** Wählt den Standarddruck aus mehreren Drucken derselben Karte im selben Set. */
export function pickStandard(prints) {
  if (!prints || prints.length === 0) return null;
  return [...prints].sort((a, b) => {
    const nfA = (a.finishes || []).includes('nonfoil') ? 0 : 1;
    const nfB = (b.finishes || []).includes('nonfoil') ? 0 : 1;
    return printScore(a) - printScore(b) || nfA - nfB || compareCollectorNumbers(a.cn, b.cn);
  })[0];
}

/** Markiert in einer Liste von Drucken EINES Sets je Karten-Identität genau einen als Standard. */
export function annotateStandard(printsOfSet) {
  const byIdentity = new Map();
  for (const p of printsOfSet) {
    if (!byIdentity.has(p.identity)) byIdentity.set(p.identity, []);
    byIdentity.get(p.identity).push(p);
  }
  for (const group of byIdentity.values()) {
    const std = pickStandard(group);
    for (const p of group) p.isStandard = p === std;
  }
  return printsOfSet;
}

/** Alle Varianten (Druck × Finish) einer Gruppe, sortiert von normal nach besonders. */
export function listVariants(prints) {
  const out = [];
  for (const print of prints) {
    const finishes = print.finishes && print.finishes.length ? print.finishes : ['nonfoil'];
    for (const finish of finishes) {
      if (!FINISHES.includes(finish)) continue;
      out.push({
        print,
        finish,
        score: variantScore(print, finish),
        tags: variantTags(print),
        label: FINISH_LABEL[finish],
        price: priceFor(print, finish),
        isStandardVariant: !!print.isStandard && finish === standardFinish(print),
      });
    }
  }
  return out.sort((a, b) => a.score - b.score || compareCollectorNumbers(a.print.cn, b.print.cn));
}

/** Das Finish der Standardvariante: nonfoil, sonst das erste verfügbare. */
export function standardFinish(print) {
  const f = print.finishes || [];
  return f.includes('nonfoil') ? 'nonfoil' : (f[0] || 'nonfoil');
}

/** Preis in EUR (Fallback USD) für ein Finish, als Zahl oder null. */
export function priceFor(print, finish) {
  const p = print.prices || {};
  const map = { nonfoil: ['eur', 'usd'], foil: ['eurFoil', 'usdFoil'], etched: ['eurEtched', 'usdEtched'] }[finish] || [];
  for (const key of map) {
    const v = p[key];
    if (typeof v === 'number' && Number.isFinite(v)) return { value: v, currency: key.startsWith('eur') ? 'EUR' : 'USD' };
  }
  return null;
}

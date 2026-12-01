// Umwandlung der Scryfall-Rohdaten in schlanke, geprüfte Datensätze.
// Nur bekannte Felder werden übernommen, Typen werden geprüft, URLs gegen die Allowlist validiert.
// So kann manipulierte oder fehlerhafte API-Antwort weder Speicher fluten noch Code einschleusen.
import { identityKey } from './identity.js';
import { isUuid, isSetCode, safeImageUrl, safeText, isAllowedUrl } from './security.js';

const str = (v, max = 200) => safeText(v, max);
const strArr = (v, max = 30) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, max).map((x) => x.slice(0, 40)) : []);
const num = (v) => {
  const n = typeof v === 'string' ? Number.parseFloat(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 1e7 ? n : null;
};

function images(source) {
  const iu = source && source.image_uris;
  if (!iu || typeof iu !== 'object') return null;
  const s = safeImageUrl(iu.small);
  const n = safeImageUrl(iu.normal);
  const l = safeImageUrl(iu.large);
  if (!s && !n) return null;
  return { s: s || n, n: n || l || s };
}

/** Schlanker Kartendruck. Gibt null zurück, wenn der Datensatz unbrauchbar ist. */
export function slimCard(raw) {
  if (!raw || typeof raw !== 'object' || raw.object !== 'card') return null;
  if (!isUuid(raw.id)) return null;
  const set = typeof raw.set === 'string' ? raw.set.toLowerCase() : '';
  if (!isSetCode(set)) return null;
  if (Array.isArray(raw.games) && !raw.games.includes('paper')) return null;

  const faces = Array.isArray(raw.card_faces) ? raw.card_faces.slice(0, 4) : [];
  const front = images(raw) || (faces[0] ? images(faces[0]) : null);
  const back = !images(raw) && faces[1] ? images(faces[1]) : null;
  const oracleText = raw.oracle_text ?? faces.map((f) => f.oracle_text || '').join('\n//\n');
  const typeLine = raw.type_line ?? faces.map((f) => f.type_line || '').join(' // ');
  const manaCost = raw.mana_cost ?? faces.map((f) => f.mana_cost || '').filter(Boolean).join(' // ');
  const colors = Array.isArray(raw.colors) ? raw.colors : (faces[0] && Array.isArray(faces[0].colors) ? faces[0].colors : []);
  const p = raw.prices || {};
  const scryfallUri = isAllowedUrl(raw.scryfall_uri, ['scryfall.com']) ? raw.scryfall_uri : null;

  return {
    id: raw.id,
    oracleId: isUuid(raw.oracle_id) ? raw.oracle_id : (faces[0] && isUuid(faces[0].oracle_id) ? faces[0].oracle_id : null),
    identity: identityKey(raw),
    name: str(raw.name),
    set,
    setName: str(raw.set_name),
    cn: str(raw.collector_number, 12),
    rarity: str(raw.rarity, 12),
    released: str(raw.released_at, 10),
    lang: str(raw.lang, 5),
    colors: strArr(colors, 5),
    colorIdentity: strArr(raw.color_identity, 5),
    typeLine: str(typeLine, 200),
    cmc: num(raw.cmc) ?? 0,
    manaCost: str(manaCost, 100),
    oracleText: str(oracleText, 2000),
    finishes: strArr(raw.finishes, 3),
    frame: str(raw.frame, 10),
    frameEffects: strArr(raw.frame_effects, 10),
    borderColor: str(raw.border_color, 12),
    fullArt: raw.full_art === true,
    promo: raw.promo === true,
    promoTypes: strArr(raw.promo_types, 15),
    textless: raw.textless === true,
    variation: raw.variation === true,
    booster: raw.booster === true,
    layout: str(raw.layout, 30),
    artist: str(raw.artist, 120),
    img: front,
    imgBack: back,
    scryfallUri,
    prices: {
      eur: num(p.eur), eurFoil: num(p.eur_foil), eurEtched: num(p.eur_etched),
      usd: num(p.usd), usdFoil: num(p.usd_foil), usdEtched: num(p.usd_etched),
    },
  };
}

/** Schlankes Set. Nur Papier-Sets (digital === false) werden übernommen. */
export function slimSet(raw) {
  if (!raw || typeof raw !== 'object' || raw.object !== 'set') return null;
  const code = typeof raw.code === 'string' ? raw.code.toLowerCase() : '';
  if (!isSetCode(code) || raw.digital === true) return null;
  const count = num(raw.card_count) ?? 0;
  if (count <= 0) return null;
  return {
    code,
    name: str(raw.name),
    type: str(raw.set_type, 30),
    released: str(raw.released_at, 10),
    count,
    parent: isSetCode(raw.parent_set_code) ? raw.parent_set_code : null,
    icon: safeImageUrl(raw.icon_svg_uri),
  };
}

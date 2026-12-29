// Erzeugt ein synthetisches Kartenpaket in Originalgröße (~38.500 Karten, ~108.000 Drucke, 975 Sets) unter tools/perf/site/
// und verlinkt die App daneben. Danach: node tools/perf/measure.mjs
// Synthetisches Datenpaket in realistischer Größe (≈ echtes Scryfall-Paket)
import { buildPackage, writePackage } from '../build-data.mjs';
import { fileURLToPath } from 'node:url';
const REPO = fileURLToPath(new URL('../../', import.meta.url));
import { cpSync, rmSync, mkdirSync, symlinkSync } from 'node:fs';
const uuid = (n) => { const h = n.toString(16).padStart(12, '0'); return `${(n * 2654435761 >>> 0).toString(16).padStart(8, '0')}-0000-4000-8000-${h}`; };
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const pick = (a) => a[Math.floor(rnd() * a.length)];
const words = 'target creature player damage draw card counter spell flying trample haste until end of turn each opponent loses life gain control artifact enchantment exile graveyard battlefield token create sacrifice return hand library search shuffle'.split(' ');
const text = (n) => Array.from({ length: n }, () => pick(words)).join(' ') + '.';
const wde = 'Kreatur Spieler Schaden ziehe Karte neutralisiere Zauberspruch fliegend Trampelschaden Eile bis zum Ende des Zuges jeder Gegner verliert Lebenspunkte erhältst Kontrolle Artefakt Verzauberung schicke ins Exil Friedhof Spielfeld Spielstein erzeuge opfere zurück Hand Bibliothek durchsuche mische'.split(' ');
const textDe = (n) => Array.from({ length: n }, () => pick(wde)).join(' ') + '.';
const COLORS = [['W'], ['U'], ['B'], ['R'], ['G'], ['W', 'U'], ['B', 'R'], [], []];
const TYPES = ['Creature — Human Wizard', 'Instant', 'Sorcery', 'Enchantment', 'Artifact', 'Legendary Creature — Elf Druid', 'Land', 'Creature — Goblin'];
const N_ORACLE = 38500, N_SETS = 975;
const oracles = Array.from({ length: N_ORACLE }, (_, i) => ({ i, name: `Card ${i} ${pick(words)}`, text: text(10 + Math.floor(rnd() * 30)), de: textDe(12 + Math.floor(rnd() * 32)), colors: pick(COLORS), type: pick(TYPES), cmc: Math.floor(rnd() * 7) }));
const sets = Array.from({ length: N_SETS }, (_, i) => ({ object: 'set', code: 's' + i.toString(36).padStart(3, '0'), name: `Set Nummer ${i}`, set_type: i % 9 === 0 ? 'masters' : 'expansion', released_at: `${1993 + Math.floor(i / 33)}-0${1 + (i % 9)}-01`, card_count: 111, digital: false, icon_svg_uri: `https://svgs.scryfall.io/sets/s${i}.svg` }));
function* cards() {
  let n = 1; let oi = 0;
  for (let s = 0; s < N_SETS; s++) {
    const set = sets[s]; const count = 111;
    for (let c = 0; c < count; c++) {
      const o = c < 60 ? oracles[(oi++) % N_ORACLE] : oracles[Math.floor(rnd() * N_ORACLE)];
      const id = uuid(n++);
      const base = { object: 'card', id, oracle_id: uuid(10_000_000 + o.i), name: o.name, lang: 'en', released_at: set.released_at, set: set.code, set_name: set.name,
        collector_number: String(c + 1), rarity: pick(['common', 'common', 'uncommon', 'rare', 'mythic']), games: ['paper'], finishes: rnd() < .5 ? ['nonfoil', 'foil'] : ['nonfoil'],
        frame: '2015', border_color: rnd() < .1 ? 'borderless' : 'black', full_art: rnd() < .05, promo: false, textless: false, variation: false, booster: true, layout: 'normal', artist: 'A',
        mana_cost: '{2}{R}', cmc: o.cmc, type_line: o.type, oracle_text: o.text, colors: o.colors, color_identity: o.colors, keywords: rnd() < .3 ? ['Flying'] : [],
        image_uris: { small: `https://cards.scryfall.io/small/front/a/b/${id}.jpg?1`, normal: `https://cards.scryfall.io/normal/front/a/b/${id}.jpg?1`, large: `https://cards.scryfall.io/large/front/a/b/${id}.jpg?1` },
        legalities: { standard: 'not_legal', modern: 'legal', legacy: 'legal', vintage: 'legal', commander: 'legal', pauper: 'not_legal' },
        prices: { eur: (rnd() * 3).toFixed(2), eur_foil: (rnd() * 8).toFixed(2), usd: '1.00', usd_foil: '2.00' } };
      yield base;
      if (rnd() < .55) {
        const did = uuid(n++);
        yield { object: 'card', id: did, oracle_id: base.oracle_id, name: o.name, lang: 'de', set: set.code, collector_number: base.collector_number, printed_name: 'Karte ' + o.i, printed_type_line: 'Kreatur — Mensch', printed_text: o.de, image_status: 'highres_scan',
          image_uris: { small: `https://cards.scryfall.io/small/front/c/d/${did}.jpg?1`, normal: `https://cards.scryfall.io/normal/front/c/d/${did}.jpg?1`, large: `https://cards.scryfall.io/large/front/c/d/${did}.jpg?1` }, games: ['paper'], prices: { eur: null } };
      }
    }
  }
}
async function* agen() { yield* cards(); }
const t0 = Date.now();
const pkg = await buildPackage(agen(), sets);
const out = fileURLToPath(new URL('./site', import.meta.url));
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
const m = writePackage(out + '/data', pkg);
for (const f of ['index.html', 'sw.js', 'manifest.webmanifest', 'css', 'icons', 'src']) symlinkSync(REPO + f, out + '/' + f);
console.log(pkg.stats, 'sets', m.sets.length, 'ms', Date.now() - t0);

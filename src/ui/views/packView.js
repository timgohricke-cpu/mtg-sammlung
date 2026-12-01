// Booster öffnen: Karten eines frisch geöffneten Boosters schnell erfassen, Tagesziel im Blick behalten.
import { h, clear, fill } from '../dom.js';
import { sanitizeSearch } from '../../core/security.js';
import { compareCollectorNumbers, FINISH_LABEL } from '../../core/variants.js';
import { displayName, smallImage } from '../../core/i18n.js';

const PACK_SET_TYPES = new Set(['expansion', 'core', 'masters', 'draft_innovation', 'funny']);
let lastSet = null;

/** Sucht passende Drucke: exakte Sammlernummer zuerst, dann Namensanfang, dann Namensteil (deutsch und englisch). */
export function findPrints(prints, input, limit = 8) {
  const q = sanitizeSearch(input).toLowerCase();
  if (!q) return [];
  const names = (p) => [p.name, p.de && p.de.name].filter(Boolean).map((n) => n.toLowerCase());
  const exact = prints.filter((p) => p.cn.toLowerCase() === q);
  const starts = prints.filter((p) => !exact.includes(p) && names(p).some((n) => n.startsWith(q)));
  const contains = prints.filter((p) => !exact.includes(p) && !starts.includes(p) && names(p).some((n) => n.includes(q)));
  return [...exact, ...starts, ...contains].slice(0, limit);
}

export function mount(container, ctx) {
  const { repo, toast } = ctx;
  const lang = () => repo.settings.cardLanguage;
  ctx.setTitle('Booster öffnen');
  const sets = repo.visibleSets().filter((s) => PACK_SET_TYPES.has(s.type));
  let code = lastSet && sets.some((s) => s.code === lastSet) ? lastSet : (sets[0] && sets[0].code);
  let prints = [];
  let current = []; // { print, finish }
  let finish = 'nonfoil';

  const today = h('div', { class: 'info-box' });
  const select = h('select', { class: 'select', 'aria-label': 'Set des Boosters' },
    sets.map((s) => h('option', { value: s.code, text: `${s.name} (${s.code.toUpperCase()})`, selected: s.code === code })));
  const input = h('input', { class: 'input', type: 'search', inputmode: 'text', placeholder: 'Sammlernummer oder Name…', 'aria-label': 'Karte suchen', maxlength: '80', autocomplete: 'off' });
  const finishBtn = h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', text: 'Foil' });
  const results = h('div', { class: 'results' });
  const packList = h('ol', { class: 'pack-list' });
  const doneBtn = h('button', { class: 'btn btn-primary', type: 'button', text: 'Booster fertig', disabled: true });

  container.append(
    today,
    h('label', { class: 'field' }, h('span', { text: 'Set' }), select),
    h('div', { class: 'row' }, input, finishBtn),
    results,
    h('h3', { text: 'Dieser Booster' }),
    packList,
    h('div', { class: 'row' }, doneBtn),
  );

  async function renderToday() {
    const packs = await repo.packsOn();
    const goal = repo.settings.dailyPackGoal;
    const n = packs.length;
    fill(today, 
      h('p', {}, h('strong', { text: `Heute geöffnet: ${n} Booster` }), h('span', { class: 'muted', text: ` · Ziel: höchstens ${goal}` })),
      n >= goal ? h('p', { class: 'warn', text: 'Tagesziel erreicht – lieber langsam eine gute Basis aufbauen 😉' }) : null);
  }

  async function loadSet() {
    if (!code) { fill(results, h('p', { class: 'muted', text: 'Keine Sets verfügbar – bitte zuerst die Set-Liste laden.' })); return; }
    lastSet = code;
    fill(results, h('p', { class: 'loading', text: 'Lade Set…' }));
    try {
      prints = (await repo.getSetPrints(code)).sort((a, b) => compareCollectorNumbers(a.cn, b.cn));
      clear(results);
      input.focus();
    } catch (err) {
      fill(results, h('p', { class: 'error', text: err.message }));
    }
  }

  function renderResults() {
    clear(results);
    for (const p of findPrints(prints, input.value)) {
      const f = p.finishes.includes(finish) ? finish : p.finishes[0];
      results.append(h('button', { class: 'result', type: 'button', on: { click: () => addCard(p, f) } },
        smallImage(p, lang()) ? h('img', { src: smallImage(p, lang()), alt: '', width: '48', height: '67', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null,
        h('span', { text: `#${p.cn} ${displayName(p, lang())}` }),
        h('span', { class: 'muted', text: FINISH_LABEL[f] })));
    }
  }

  async function addCard(print, f) {
    try {
      await repo.addCopy(print, f, 1);
      current.push({ print, finish: f });
      input.value = '';
      clear(results);
      renderPack();
      input.focus();
    } catch (err) { toast(err.message, { type: 'error' }); }
  }

  function renderPack() {
    clear(packList);
    current.forEach((item, i) => {
      packList.append(h('li', {},
        h('span', { text: `#${item.print.cn} ${displayName(item.print, lang())}${item.finish !== 'nonfoil' ? ' (' + FINISH_LABEL[item.finish] + ')' : ''}` }),
        h('button', { class: 'btn btn-small', type: 'button', text: 'Rückgängig', on: { click: async () => {
          await repo.addCopy(item.print, item.finish, -1);
          current.splice(i, 1);
          renderPack();
        } } })));
    });
    doneBtn.disabled = current.length === 0;
  }

  select.addEventListener('change', () => { code = select.value; current = []; renderPack(); loadSet(); });
  input.addEventListener('input', renderResults);
  finishBtn.addEventListener('click', () => {
    finish = finish === 'foil' ? 'nonfoil' : 'foil';
    finishBtn.classList.toggle('active', finish === 'foil');
    finishBtn.setAttribute('aria-pressed', String(finish === 'foil'));
    renderResults();
  });
  doneBtn.addEventListener('click', async () => {
    await repo.addPack({ set: code, cards: current.map((c) => c.print.id) });
    toast(`Booster mit ${current.length} Karten gespeichert`);
    current = [];
    renderPack();
    renderToday();
  });

  renderToday();
  loadSet();
  return () => {};
}

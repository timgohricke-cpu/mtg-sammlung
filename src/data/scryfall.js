// Scryfall-API-Client: Ratenbegrenzung, Zeitlimit, Wiederholungen bei 429/5xx, Host-Allowlist,
// Größenlimit und sichere JSON-Verarbeitung. Alle Abfragen werden aus validierten Bausteinen zusammengesetzt.
import { API_BASE, NETWORK } from '../config.js';
import { isAllowedApiUrl, safeJsonParse, isSetCode, isUuid, createRateLimiter } from '../core/security.js';
import { slimCard, slimSet, slimLocalized, attachLocalized } from '../core/model.js';
import { annotateStandard } from '../core/variants.js';

export class ApiError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'ApiError'; this.status = status; }
}

function linkSignals(outer, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new ApiError('Zeitüberschreitung', 408)), timeoutMs);
  const onAbort = () => ctrl.abort(outer.reason);
  if (outer) {
    if (outer.aborted) ctrl.abort(outer.reason);
    else outer.addEventListener('abort', onAbort, { once: true });
  }
  return { signal: ctrl.signal, done: () => { clearTimeout(timer); if (outer) outer.removeEventListener('abort', onAbort); } };
}

export function createScryfallClient({
  fetchImpl = (...a) => globalThis.fetch(...a),
  limiter = createRateLimiter(NETWORK.minDelayMs),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {

  async function getJson(url, signal) {
    if (!isAllowedApiUrl(url)) throw new ApiError('Blockierte URL (nicht auf der Allowlist)');
    for (let attempt = 0; ; attempt++) {
      if (signal && signal.aborted) throw new ApiError('Abgebrochen', 499);
      const linked = linkSignals(signal, NETWORK.timeoutMs);
      let res;
      try {
        res = await limiter(() => fetchImpl(url, {
          method: 'GET',
          headers: { Accept: 'application/json;q=0.9,*/*;q=0.8' },
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
          cache: 'default',
          mode: 'cors',
          signal: linked.signal,
        }));
      } catch (err) {
        linked.done();
        if (signal && signal.aborted) throw new ApiError('Abgebrochen', 499);
        if (attempt < NETWORK.maxRetries) { await sleep(500 * 2 ** attempt); continue; }
        throw new ApiError('Netzwerkfehler – bist du online?');
      }
      try {
        if (res.status === 404) return null;
        if (res.status === 429 || res.status >= 500) {
          if (attempt < NETWORK.maxRetries) { await sleep(1000 * 2 ** attempt); continue; }
          throw new ApiError('Scryfall ist gerade überlastet, bitte später erneut versuchen', res.status);
        }
        if (!res.ok) throw new ApiError('Anfrage fehlgeschlagen (' + res.status + ')', res.status);
        const type = (res.headers.get('content-type') || '').toLowerCase();
        if (!type.includes('application/json')) throw new ApiError('Unerwartete Antwort vom Server');
        const len = Number(res.headers.get('content-length') || 0);
        if (len > NETWORK.maxResponseBytes) throw new ApiError('Antwort zu groß');
        const text = await res.text();
        if (text.length > NETWORK.maxResponseBytes) throw new ApiError('Antwort zu groß');
        return safeJsonParse(text);
      } finally {
        linked.done();
      }
    }
  }

  async function paginate(firstUrl, onPage, signal) {
    let url = firstUrl;
    let pages = 0;
    while (url) {
      if (++pages > NETWORK.maxPagesPerQuery) throw new ApiError('Zu viele Seiten – Abfrage abgebrochen');
      const body = await getJson(url, signal);
      if (!body) return; // keine Treffer
      if (body.object !== 'list' || !Array.isArray(body.data)) throw new ApiError('Unerwartetes Datenformat');
      onPage(body);
      url = body.has_more === true && isAllowedApiUrl(body.next_page) ? body.next_page : null;
    }
  }

  function searchUrl(query, unique = 'prints') {
    const params = new URLSearchParams(unique === 'prints'
      ? { q: query, unique: 'prints', order: 'set', include_extras: 'true', include_variations: 'true' }
      : { q: query, unique: 'cards', order: 'name' });
    return `${API_BASE}/cards/search?${params}`;
  }

  /** Lädt deutsche Drucke zu einer Abfrage. Fehler (außer Abbruch) führen nur zu "keine deutschen Daten". */
  async function fetchGerman(query, signal) {
    const out = [];
    try {
      await paginate(searchUrl(`${query} lang:de`), (body) => {
        for (const raw of body.data) { const l = slimLocalized(raw); if (l) out.push(l); }
      }, signal);
    } catch (err) {
      if (signal && signal.aborted) throw err;
      return [];
    }
    return out;
  }

  return {
    getJson,

    /** Alle Papier-Sets. */
    async fetchSets(signal) {
      const body = await getJson(`${API_BASE}/sets`, signal);
      if (!body || body.object !== 'list' || !Array.isArray(body.data)) throw new ApiError('Unerwartetes Datenformat');
      return body.data.map(slimSet).filter(Boolean);
    },

    /** Alle Papier-Drucke eines Sets, mit markiertem Standarddruck je Karte. */
    async fetchSetCards(code, { signal, onProgress } = {}) {
      if (!isSetCode(code)) throw new ApiError('Ungültiger Set-Code');
      const prints = [];
      await paginate(searchUrl(`e:${code} game:paper`), (body) => {
        for (const raw of body.data) {
          const c = slimCard(raw);
          if (c && c.set === code) prints.push(c);
        }
        if (onProgress) onProgress({ loaded: prints.length, total: Number(body.total_cards) || prints.length, phase: 'en' });
      }, signal);
      if (prints.length) {
        if (onProgress) onProgress({ loaded: prints.length, total: prints.length, phase: 'de' });
        attachLocalized(prints, await fetchGerman(`e:${code} game:paper`, signal));
      }
      return annotateStandard(prints);
    },

    /**
     * Aktuelle Bannliste eines Formats: Oracle-IDs der gebannten und eingeschränkten Karten.
     * @returns {{ banned: string[], restricted: string[] }}
     */
    async fetchBanlist(format, { signal } = {}) {
      if (!/^[a-z]{2,20}$/.test(format)) throw new ApiError('Ungültiges Format');
      const collect = async (kind) => {
        const ids = [];
        await paginate(searchUrl(`${kind}:${format}`, 'cards'), (body) => {
          for (const raw of body.data) if (raw && isUuid(raw.oracle_id)) ids.push(raw.oracle_id);
        }, signal);
        return [...new Set(ids)];
      };
      const banned = await collect('banned');
      const restricted = format === 'vintage' ? await collect('restricted') : [];
      return { banned, restricted };
    },

    /** Eine Karte über ihren exakten englischen Namen (für Testgegner-Bilder und Deck-Import). */
    async fetchNamed(name, { signal } = {}) {
      if (typeof name !== 'string' || name.length < 2 || name.length > 141 || !/^[\p{L}\p{N} ,.'!?&:/+-]+$/u.test(name)) return null;
      const body = await getJson(`${API_BASE}/cards/named?${new URLSearchParams({ exact: name })}`, signal);
      return body ? slimCard(body) : null;
    },

    /** Alle Papier-Drucke einer Oracle-ID über alle Sets (für "Auch in diesen Sets"). */
    async fetchPrintsByOracle(oracleId, { signal } = {}) {
      if (!isUuid(oracleId)) throw new ApiError('Ungültige Oracle-ID');
      const prints = [];
      await paginate(searchUrl(`oracleid:${oracleId} game:paper`), (body) => {
        for (const raw of body.data) { const c = slimCard(raw); if (c) prints.push(c); }
      }, signal);
      if (prints.length) attachLocalized(prints, await fetchGerman(`oracleid:${oracleId} game:paper`, signal));
      // Standard je Set bestimmen (innerhalb eines Sets bilden diese Drucke die komplette Gruppe).
      const bySet = new Map();
      for (const p of prints) { if (!bySet.has(p.set)) bySet.set(p.set, []); bySet.get(p.set).push(p); }
      for (const list of bySet.values()) annotateStandard(list);
      return prints;
    },
  };
}

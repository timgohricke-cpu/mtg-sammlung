// Datenpaket-Client: lädt das wöchentlich von GitHub gebaute Kartenpaket von der EIGENEN Seite (./data/…).
// Gleicher Ursprung, trotzdem wird alles geprüft (Größe, Typ, sicheres JSON; Inhalte prüft der Codec).
import { safeJsonParse, isSetCode } from '../core/security.js';

export const PACKAGE_FORMAT = 1;
const MAX_BYTES = 80 * 1024 * 1024;
const HASH_RE = /^[0-9a-f]{8,64}$/;

export class PackageError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'PackageError'; this.status = status; }
}

export function createPackageClient({ fetchImpl = (...a) => globalThis.fetch(...a), base = './data/' } = {}) {
  if (!/^\.\/[a-z0-9_/-]*\/$/.test(base)) throw new PackageError('Ungültiger Paketpfad');

  async function getJson(path, { signal, bust = null } = {}) {
    if (!/^[a-z0-9_/-]+\.json$/.test(path) || path.includes('..')) throw new PackageError('Ungültiger Dateiname');
    const url = base + path + (bust ? `?h=${bust}` : '');
    let res;
    try {
      res = await fetchImpl(url, { credentials: 'omit', cache: bust ? 'default' : 'no-cache', redirect: 'error', signal });
    } catch (err) {
      if (signal && signal.aborted) throw new PackageError('Abgebrochen', 499);
      throw new PackageError('Netzwerkfehler beim Laden des Kartenpakets');
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new PackageError(`Kartenpaket nicht verfügbar (${res.status})`, res.status);
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (type && !type.includes('json')) throw new PackageError('Unerwarteter Dateityp im Kartenpaket');
    const len = Number(res.headers.get('content-length') || 0);
    if (len > MAX_BYTES) throw new PackageError('Datei im Kartenpaket zu groß');
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new PackageError('Datei im Kartenpaket zu groß');
    return safeJsonParse(text);
  }

  return {
    /** Manifest oder null, wenn (noch) kein Paket existiert. */
    async manifest({ signal } = {}) {
      const m = await getJson('manifest.json', { signal });
      if (!m) return null;
      if (m.format !== PACKAGE_FORMAT || !m.oracle || !HASH_RE.test(String(m.oracle.hash)) || !Array.isArray(m.sets)) {
        throw new PackageError('Kartenpaket hat ein unbekanntes Format – bitte App aktualisieren');
      }
      const sets = m.sets.filter((s) => s && isSetCode(s.code) && HASH_RE.test(String(s.hash)) && /^sets\/[a-z0-9]{2,8}\.json$/.test(String(s.file)));
      return {
        generatedAt: typeof m.generatedAt === 'string' ? m.generatedAt.slice(0, 40) : '',
        oracle: { hash: m.oracle.hash, bytes: Number(m.oracle.bytes) || 0, count: Number(m.oracle.count) || 0 },
        sets,
        totalBytes: (Number(m.oracle.bytes) || 0) + sets.reduce((s, x) => s + (Number(x.bytes) || 0), 0),
      };
    },
    async oracle(hash, { signal } = {}) {
      const body = await getJson('oracle.json', { signal, bust: hash });
      if (!body || !Array.isArray(body.records)) throw new PackageError('Kartenpaket unvollständig (Oracle)');
      return body.records;
    },
    async set(entry, { signal } = {}) {
      const body = await getJson(entry.file, { signal, bust: entry.hash });
      if (!body || body.set !== entry.code || !Array.isArray(body.prints)) throw new PackageError(`Kartenpaket unvollständig (${entry.code})`);
      return body.prints;
    },
  };
}

// "App installieren" (Android/Chrome): fängt das Installationsangebot des Browsers ab, damit die App mit
// einem Klick als richtige App (mit Icon im App-Menü) installiert werden kann.
export function createInstaller(win = globalThis.window) {
  let deferred = null;
  const listeners = new Set();
  const notify = () => { for (const fn of listeners) { try { fn(); } catch { /* ignorieren */ } } };
  const standalone = () => {
    try { return !!(win.matchMedia && win.matchMedia('(display-mode: standalone)').matches) || win.navigator.standalone === true; } catch { return false; }
  };
  if (win && win.addEventListener) {
    win.addEventListener('beforeinstallprompt', (ev) => { ev.preventDefault(); deferred = ev; notify(); });
    win.addEventListener('appinstalled', () => { deferred = null; notify(); });
  }
  return {
    /** Kann jetzt mit einem Klick installiert werden? */
    get available() { return !!deferred; },
    get installed() { return standalone(); },
    get isAndroid() { return /Android/i.test((win && win.navigator && win.navigator.userAgent) || ''); },
    async install() {
      if (!deferred) return 'unavailable';
      const ev = deferred;
      deferred = null;
      await ev.prompt();
      const choice = await ev.userChoice.catch(() => ({ outcome: 'dismissed' }));
      notify();
      return choice.outcome;
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

// Minimaler Event-Bus, damit Module lose gekoppelt bleiben.
export function createBus() {
  const handlers = new Map();
  return {
    on(type, fn) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(fn);
      return () => handlers.get(type).delete(fn);
    },
    emit(type, payload) {
      const set = handlers.get(type);
      if (!set) return;
      for (const fn of [...set]) {
        try { fn(payload); } catch (err) { console.error('[bus]', type, err); }
      }
    },
  };
}

// Test setup: some environments ship without localStorage; provide a
// minimal in-memory stand-in for it, so tests that rely on it still run.
// Data keys are own enumerable properties (as in browsers); methods are
// non-enumerable, as on a real Storage object.
if (typeof globalThis.localStorage === 'undefined') {
  const store = new Map<string, string>();
  const ls = {} as unknown as Storage;

  Object.defineProperty(ls, 'length', {
    get: () => store.size,
    enumerable: false,
    configurable: true,
  });
  Object.defineProperty(ls, 'clear', {
    value: () => {
      for (const k of Array.from(store.keys())) {
        delete (ls as unknown as Record<string, string>)[k];
      }
      store.clear();
    },
    enumerable: false,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(ls, 'getItem', {
    value: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
    enumerable: false,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(ls, 'key', {
    value: (i: number) => Array.from(store.keys())[i] ?? null,
    enumerable: false,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(ls, 'removeItem', {
    value: (k: string) => {
      store.delete(k);
      delete (ls as unknown as Record<string, string>)[k];
    },
    enumerable: false,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(ls, 'setItem', {
    value: (k: string, v: string) => {
      const val = String(v);
      store.set(k, val);
      Object.defineProperty(ls, k, {
        value: val,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    },
    enumerable: false,
    configurable: true,
    writable: true,
  });

  Object.defineProperty(globalThis, 'localStorage', {
    value: ls,
    configurable: true,
    writable: true,
  });
}

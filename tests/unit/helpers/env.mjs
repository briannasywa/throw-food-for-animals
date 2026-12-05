// Browser stubs for unit tests. src/difficulty.js reads `location.search` and `localStorage` at import time and
// src/gameState.js reads/writes `localStorage` on every new GameState() / save(), so the stubs must be installed
// BEFORE the game modules are imported (use dynamic import after calling installBrowserStubs / loadGame).
//
// Each test file runs in its own process (node --test), so the module state (MODE, D, the hard-mode ZONES
// income compression) is per file. Inside a file, isolate tests with freshState(): a new in-memory storage
// plus a new GameState that reads from it.

const SRC = new URL('../../../src/', import.meta.url);

/** In-memory Web Storage (getItem/setItem/removeItem/clear/key/length) with a dump() helper for assertions. */
export function memoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial).map(([k, v]) => [k, String(v)]));
  return {
    getItem: (k) => (store.has(String(k)) ? store.get(String(k)) : null),
    setItem: (k, v) => { store.set(String(k), String(v)); },
    removeItem: (k) => { store.delete(String(k)); },
    clear: () => { store.clear(); },
    key: (i) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
    dump: () => Object.fromEntries(store),
  };
}

/** Storage that throws on every call (private mode / blocked storage). */
export function throwingStorage() {
  const boom = () => { throw new Error('storage blocked'); };
  return { getItem: boom, setItem: boom, removeItem: boom, clear: boom, key: boom, length: 0 };
}

const setGlobal = (name, value) => {
  // defineProperty instead of assignment: newer Node versions may expose a read-only/accessor localStorage
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true, enumerable: true });
};

/** Replace globalThis.localStorage with a fresh store (optionally pre-filled). Returns the store. */
export function useStorage(storage = memoryStorage()) {
  setGlobal('localStorage', storage);
  return storage;
}

/** Install localStorage + location stubs. `search` is the page query string, e.g. '?mode=hard'. */
export function installBrowserStubs({ search = '?mode=hard', storage = memoryStorage() } = {}) {
  setGlobal('location', { search, href: `http://localhost/${search}`, reload() {} });
  return useStorage(storage);
}

/** Import a src module. `bust` adds a query so the module (but not its imports) is evaluated again. */
export function importSrc(file, bust = '') {
  const url = new URL(file, SRC);
  if (bust) url.search = `?bust=${encodeURIComponent(bust)}`;
  return import(url.href);
}

/**
 * Install stubs for `mode` and import the game modules once.
 * @returns everything the economy tests need, plus freshState(saveData?) for per-test isolation.
 */
export async function loadGame(mode = 'hard') {
  installBrowserStubs({ search: `?mode=${mode}` });
  const gameState = await importSrc('gameState.js');
  const difficulty = await importSrc('difficulty.js');
  const gameData = await importSrc('gameData.js');
  const web3Config = await importSrc('web3Config.js');
  if (difficulty.MODE !== mode) throw new Error(`expected mode ${mode}, got ${difficulty.MODE}`);

  /**
   * New isolated GameState backed by a fresh in-memory storage.
   * @param {object|string|null} save  save object (or raw string) stored under SAVE_KEY before construction
   * @param {object} extra             extra storage entries
   */
  const freshState = (save = null, extra = {}) => {
    const init = { ...extra };
    if (save !== null && save !== undefined) init[gameState.SAVE_KEY] = typeof save === 'string' ? save : JSON.stringify(save);
    useStorage(memoryStorage(init));
    return new gameState.GameState();
  };

  /** Re-create a GameState from the storage currently installed (= what a page reload would see). */
  const reload = () => new gameState.GameState();

  /** Saved object as JSON (what localStorage / the cloud actually keep), or null when nothing was saved. */
  const stored = () => JSON.parse(globalThis.localStorage.getItem(gameState.SAVE_KEY));

  /** Write a raw save object into the current storage (e.g. to simulate another device / an old version). */
  const writeSave = (save) => globalThis.localStorage.setItem(gameState.SAVE_KEY, JSON.stringify(save));

  /** Copy of an animal from ZONES (hard mode has compressed baseCps), ready for addAnimal / inventory. */
  const animal = (id, extraFields = {}) => {
    for (const z of gameData.ZONES) {
      const a = z.animals.find(x => x.id === id);
      if (a) return { id: a.id, name: a.name, rarity: a.rarity, baseCps: a.baseCps, color: a.color, zoneName: z.name, mutation: 'Normal', ...extraFields };
    }
    throw new Error(`unknown animal ${id}`);
  };

  const zone = (id) => gameData.ZONES.find(z => z.id === id);

  return { ...gameState, ...difficulty, ...gameData, web3: web3Config, freshState, reload, stored, writeSave, animal, zone };
}

/** JSON round trip: the shape a save has after localStorage / cloud (undefined keys dropped). */
export const json = (v) => JSON.parse(JSON.stringify(v));

/** Collect paths of numbers that are not finite (NaN / ±Infinity) anywhere inside `value`. */
export function nonFiniteNumbers(value, path = '$', out = []) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) out.push(`${path} = ${value}`);
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => nonFiniteNumbers(v, `${path}[${i}]`, out));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) nonFiniteNumbers(v, `${path}.${k}`, out);
  }
  return out;
}

/** Local-time timestamp (todayKey() in gameState.js uses the local date). */
export const localTime = (y, m, d, h = 12) => new Date(y, m - 1, d, h, 0, 0).getTime();

// The results store of the shell (docs/plans/viewer.md 3.6): the newest payload of each kind, plus staleness.
import type { ResultsMap, ResultsStore } from "./panelApi";

type Key = keyof ResultsMap;

export interface ShellResults extends ResultsStore {
  /** Marks keys stale (a newer input was submitted). */
  markStale(keys: readonly Key[]): void;
  /** Ends staleness without a new value (the newest input settled and this stage did not change). */
  markFresh(keys: readonly Key[]): void;
  /** Forgets a value (for example the measurement after the table shape changed). */
  clear(key: Key): void;
}

export function createResultsStore(): ShellResults {
  const values = new Map<Key, unknown>();
  const stale = new Set<Key>();
  const subs = new Map<Key, Set<(v: never) => void>>();
  const staleSubs = new Set<(key: Key, stale: boolean) => void>();
  const setStale = (key: Key, on: boolean) => {
    if (stale.has(key) === on) return;
    if (on) stale.add(key);
    else stale.delete(key);
    for (const cb of [...staleSubs]) cb(key, on);
  };
  return {
    get: <K extends Key>(key: K) => values.get(key) as ResultsMap[K] | undefined,
    set<K extends Key>(key: K, value: ResultsMap[K]) {
      values.set(key, value);
      setStale(key, false);
      for (const cb of [...(subs.get(key) ?? [])]) (cb as (v: ResultsMap[K]) => void)(value);
    },
    on<K extends Key>(key: K, cb: (value: ResultsMap[K]) => void) {
      let s = subs.get(key);
      if (!s) {
        s = new Set();
        subs.set(key, s);
      }
      const f = cb as (v: never) => void;
      s.add(f);
      if (values.has(key)) cb(values.get(key) as ResultsMap[K]);
      return () => {
        s.delete(f);
      };
    },
    isStale: (key) => stale.has(key),
    onStale(cb) {
      staleSubs.add(cb);
      return () => {
        staleSubs.delete(cb);
      };
    },
    markStale(keys) {
      for (const k of keys) if (values.has(k)) setStale(k, true);
    },
    markFresh(keys) {
      for (const k of keys) setStale(k, false);
    },
    clear(key) {
      values.delete(key);
      setStale(key, false);
    },
  };
}

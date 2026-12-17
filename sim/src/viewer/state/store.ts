// The single state store (docs/plans/viewer.md 3.1). Immutable updates; deep-equal changes are ignored.
import type { AppState, Domain } from "./types";

export interface ChangeInfo {
  rev: number;
  paths: string[];
  domains: ReadonlySet<Domain>;
  source: string;
}
export interface Store {
  readonly rev: number; // +1 on every change
  get(): AppState; // treat as immutable
  set(path: string, value: unknown, source?: string): void; // dotted path, e.g. "design.stick.diameter"
  replace(next: AppState, source?: string): void; // paths found by deep comparison
  subscribe(cb: (state: AppState, change: ChangeInfo) => void): () => void; // called synchronously
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") return Number.isNaN(a) && Number.isNaN(b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (!ArrayBuffer.isView(a) || !ArrayBuffer.isView(b)) return false;
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!deepEqual(x[i], y[i])) return false;
    return true;
  }
  if (Array.isArray(a)) {
    const y = b as unknown[];
    if (a.length !== y.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], y[i])) return false;
    return true;
  }
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  }
  return true;
}

export function domainOf(path: string): Domain {
  const head = path.split(".")[0];
  if (head === "table" || head === "tableMeta") return "table";
  if (head === "design" || head === "rig" || head === "view") return head;
  throw new Error(`Path "${path}" is not in the app state.`);
}

export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const key of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/** New object with `value` at `path`; new objects along the path, everything else shared. */
export function setPath<T>(obj: T, path: string, value: unknown): T {
  const keys = path.split(".");
  const rec = (cur: unknown, i: number): unknown => {
    if (i === keys.length) return value;
    const k = keys[i];
    if (Array.isArray(cur)) {
      const copy = cur.slice();
      copy[Number(k)] = rec(cur[Number(k)], i + 1);
      return copy;
    }
    const base = cur !== null && typeof cur === "object" ? (cur as Record<string, unknown>) : {};
    return { ...base, [k]: rec(base[k], i + 1) };
  };
  return rec(obj, 0) as T;
}

/** Leaf paths where two states differ. Plain objects are entered; arrays and other values are leaves. */
export function diffPaths(a: unknown, b: unknown, prefix = ""): string[] {
  const isObj = (x: unknown) => x !== null && typeof x === "object" && !Array.isArray(x) && !ArrayBuffer.isView(x);
  if (isObj(a) && isObj(b)) {
    const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
    const out: string[] = [];
    for (const k of keys) out.push(...diffPaths((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], prefix ? `${prefix}.${k}` : k));
    return out;
  }
  return deepEqual(a, b) ? [] : [prefix];
}

export function createStore(initial: AppState): Store {
  let state = initial;
  let rev = 0;
  const subs = new Set<(state: AppState, change: ChangeInfo) => void>();
  const notify = (paths: string[], source: string) => {
    rev++;
    const domains = new Set<Domain>();
    for (const p of paths) {
      try {
        domains.add(domainOf(p));
      } catch {
        // schema field or unknown top-level key: no domain
      }
    }
    const change: ChangeInfo = { rev, paths, domains, source };
    for (const cb of [...subs]) cb(state, change);
  };
  return {
    get rev() {
      return rev;
    },
    get: () => state,
    set(path, value, source = "api") {
      if (deepEqual(getPath(state, path), value)) return;
      state = setPath(state, path, value);
      notify([path], source);
    },
    replace(next, source = "api") {
      const paths = diffPaths(state, next);
      if (paths.length === 0) return;
      state = next;
      notify(paths, source);
    },
    subscribe(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
  };
}

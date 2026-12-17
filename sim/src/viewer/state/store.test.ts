import { describe, expect, it } from "vitest";
import { defaultState } from "./defaults";
import { createStore, deepEqual, diffPaths, domainOf, getPath, setPath } from "./store";
import { mockDefaults } from "./testFixture";

describe("store", () => {
  it("set changes one path, counts revisions and reports domains", () => {
    const s0 = defaultState(mockDefaults());
    const store = createStore(s0);
    const seen: { paths: string[]; domains: string[]; source: string; rev: number }[] = [];
    store.subscribe((_s, c) => seen.push({ paths: c.paths, domains: [...c.domains], source: c.source, rev: c.rev }));
    store.set("design.isolation", 0.5, "test");
    expect(store.rev).toBe(1);
    expect(store.get().design.isolation).toBe(0.5);
    expect(s0.design.isolation).not.toBe(0.5); // immutable
    expect(store.get().table).toBe(s0.table); // untouched branches are shared
    expect(seen).toEqual([{ paths: ["design.isolation"], domains: ["design"], source: "test", rev: 1 }]);
  });

  it("ignores deep-equal changes", () => {
    const store = createStore(defaultState(mockDefaults()));
    let calls = 0;
    store.subscribe(() => calls++);
    store.set("design.isolation", store.get().design.isolation);
    store.replace(structuredClone(store.get()));
    expect(calls).toBe(0);
    expect(store.rev).toBe(0);
  });

  it("replace finds the changed paths; arrays are leaves", () => {
    const store = createStore(defaultState(mockDefaults()));
    const s = store.get();
    const A = structuredClone(s.table.A);
    A[1][2][3] = 0.3;
    let paths: string[] = [];
    let domains: string[] = [];
    store.subscribe((_s, c) => {
      paths = c.paths;
      domains = [...c.domains];
    });
    store.replace({ ...s, table: { ...s.table, A }, view: { ...s.view, exaggeration: 2 } });
    expect(paths.sort()).toEqual(["table.A", "view.exaggeration"]);
    expect(domains.sort()).toEqual(["table", "view"]);
  });

  it("unsubscribe stops calls", () => {
    const store = createStore(defaultState(mockDefaults()));
    let calls = 0;
    const off = store.subscribe(() => calls++);
    store.set("view.exaggeration", 3);
    off();
    store.set("view.exaggeration", 4);
    expect(calls).toBe(1);
  });

  it("helpers", () => {
    expect(deepEqual({ a: [1, NaN] }, { a: [1, NaN] })).toBe(true);
    expect(deepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(domainOf("tableMeta.regions")).toBe("table");
    expect(domainOf("rig.seed")).toBe("rig");
    expect(getPath({ a: { b: 2 } }, "a.b")).toBe(2);
    const o = { a: { b: 1 }, c: { d: 1 } };
    const n = setPath(o, "a.b", 2);
    expect(n).toEqual({ a: { b: 2 }, c: { d: 1 } });
    expect(n.c).toBe(o.c);
    expect(o.a.b).toBe(1);
    expect(diffPaths({ a: { b: 1, c: [1] } }, { a: { b: 1, c: [2] } })).toEqual(["a.c"]);
  });
});

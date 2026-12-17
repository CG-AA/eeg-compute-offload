import { describe, expect, it } from "vitest";
import { measuredHash, modelHash } from "./modelHash";
import { createResultsStore } from "./results";
import type { MeasuredView } from "../worker/protocol";

describe("results store", () => {
  it("on calls back at once and on each set; staleness ends on set or markFresh", () => {
    const r = createResultsStore();
    const seen: unknown[] = [];
    const stale: string[] = [];
    r.onStale((k, s) => stale.push(`${k}:${String(s)}`));
    r.on("reports", (v) => seen.push(v));
    r.markStale(["reports"]); // no value yet: not stale
    expect(r.isStale("reports")).toBe(false);
    r.set("reports", { a: {} as never });
    r.markStale(["reports"]);
    expect(r.isStale("reports")).toBe(true);
    r.markFresh(["reports"]);
    expect(r.isStale("reports")).toBe(false);
    const off = r.on("reports", (v) => seen.push(v));
    expect(seen.length).toBe(2);
    off();
    r.set("reports", {});
    expect(seen.length).toBe(3);
    r.clear("reports");
    expect(r.get("reports")).toBeUndefined();
    expect(stale).toEqual(["reports:true", "reports:false"]);
  });
});

describe("hashes", () => {
  it("model hash is 8 hex characters and changes with the data", () => {
    const h0 = modelHash({});
    expect(h0).toMatch(/^[0-9a-f]{8}$/);
    const h1 = modelHash({ modes: { modes: [{ index: 0, freqHz: 1, freqHzModel: 1, zeta: 0.1, kind: "population" }] } });
    expect(h1).not.toBe(h0);
    expect(measuredHash(undefined)).toBe("");
    const m = { csd: { shape: [1, 1, 1], re: new Float64Array([1]), im: new Float64Array([0]) } } as unknown as MeasuredView;
    expect(measuredHash(m)).toMatch(/^[0-9a-f]{8}$/);
  });
});

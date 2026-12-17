// VA16: hash, number formatting and glossary of the render kit. docs/plans/viewer.md 3.7, 3.10, 4.11 and 6.1.
import { describe, expect, it } from "vitest";
import { hashFloats, hashString } from "../../../src/viewer/kit/hash";
import { formatPct, formatQty } from "../../../src/viewer/kit/format";
import { GLOSSARY } from "../../../src/viewer/kit/glossary";

/** Reference FNV-1a (32 bit) over the little-endian bytes of each array as Float64Array (section 4.11). */
function fnv(...arrays: ArrayLike<number>[]): string {
  let h = 0x811c9dc5;
  for (const a of arrays) {
    const f = Float64Array.from(Array.from(a));
    const bytes = new Uint8Array(f.byteLength);
    const view = new DataView(bytes.buffer);
    f.forEach((v, i) => view.setFloat64(8 * i, v, true));
    for (const byte of bytes) {
      h ^= byte;
      h = Math.imul(h, 0x01000193);
    }
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

describe("VA16 hash", () => {
  it("hashFloats is 32-bit FNV-1a over little-endian float64 bytes, 8 lower-case hex characters", () => {
    const x = [1, 2.5, -3e-7];
    const y = Float32Array.of(0.25, 7);
    const h = hashFloats(x, y);
    expect(h).toMatch(/^[0-9a-f]{8}$/);
    expect(h).toBe(fnv(x, y));
    expect(hashFloats(Float64Array.from(x), Float64Array.from(y))).toBe(h);
    expect(hashFloats([1, 2.5, -3e-7], [0.25, 7])).toBe(h);
    expect(hashFloats([1, 2.5, -3e-7 * 1.0000001], y)).not.toBe(h);
    expect(hashFloats([3, 4], [5])).not.toBe(hashFloats([5], [3, 4]));
  });

  it("hashString is 8 hex characters and depends on the text", () => {
    expect(hashString("abc")).toMatch(/^[0-9a-f]{8}$/);
    expect(hashString("abc")).toBe(hashString("abc"));
    expect(hashString("abc")).not.toBe(hashString("abd"));
  });
});

describe("VA16 format", () => {
  it("formatQty and formatPct", () => {
    expect(formatQty(0.0025, "m")).toBe("2.50 mm");
    expect(formatQty(2667, "N/m")).toBe("2.67 kN/m");
    expect(formatQty(Infinity, "Hz")).toContain("∞");
    expect(formatPct(0.00445)).toBe("0.445 %");
  });
});

describe("VA16 glossary", () => {
  it("has the 16 keys, each 40 to 260 characters", () => {
    const keys = [
      "csd",
      "transfer",
      "coherence",
      "phase",
      "density",
      "welch",
      "mar",
      "logGain",
      "leadField",
      "mode",
      "dampingRatio",
      "innovation",
      "relError",
      "fitBack",
      "identifiability",
      "modelTime",
    ];
    expect(Object.keys(GLOSSARY).sort()).toEqual([...keys].sort());
    for (const k of keys) {
      const text = (GLOSSARY as Record<string, string>)[k];
      expect(text.length, k).toBeGreaterThanOrEqual(40);
      expect(text.length, k).toBeLessThanOrEqual(260);
    }
  });
});

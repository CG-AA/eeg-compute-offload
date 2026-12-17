import { describe, expect, it } from "vitest";
import { formatNum, formatPct, formatQty } from "./format";
import { GLOSSARY } from "./glossary";
import { hashFloats, hashString } from "./hash";

describe("hashFloats", () => {
  it("matches FNV-1a of the empty input and of a known value", () => {
    expect(hashFloats()).toBe("811c9dc5");
    // 1.0 as little-endian float64 is 00 00 00 00 00 00 f0 3f.
    let h = 0x811c9dc5;
    for (const b of [0, 0, 0, 0, 0, 0, 0xf0, 0x3f]) {
      h ^= b;
      h = Math.imul(h, 0x01000193);
    }
    expect(hashFloats([1])).toBe((h >>> 0).toString(16).padStart(8, "0"));
  });

  it("depends on content and order, not on array type", () => {
    expect(hashFloats(Float32Array.of(0.5, 2))).toBe(hashFloats([0.5, 2]));
    expect(hashFloats([1, 2])).not.toBe(hashFloats([2, 1]));
    expect(hashFloats([1], [2])).toBe(hashFloats([1, 2]));
    expect(hashFloats([NaN])).toMatch(/^[0-9a-f]{8}$/);
    expect(hashFloats([0])).not.toBe(hashFloats([-0]));
  });

  it("hashString covers UTF-16 code units", () => {
    expect(hashString("")).toBe("811c9dc5");
    expect(hashString("µ")).not.toBe(hashString("u"));
    expect(hashString("ab")).not.toBe(hashString("ba"));
  });
});

describe("format", () => {
  it("formatNum", () => {
    expect(formatNum(0)).toBe("0");
    expect(formatNum(1.23456)).toBe("1.23");
    expect(formatNum(-0.5)).toBe("-0.500");
    expect(formatNum(2667)).toBe("2667");
    expect(formatNum(123.4)).toBe("123");
    expect(formatNum(1.5e-5)).toBe("1.50e-5");
    expect(formatNum(2.5e7)).toBe("2.50e+7");
    expect(formatNum(NaN)).toBe("–");
    expect(formatNum(Infinity)).toBe("∞");
    expect(formatNum(-Infinity)).toBe("-∞");
  });

  it("formatQty chooses an SI prefix", () => {
    expect(formatQty(0.0025, "m")).toBe("2.50 mm");
    expect(formatQty(2667, "N/m")).toBe("2.67 kN/m");
    expect(formatQty(4e-11, "m")).toBe("40.0 pm");
    expect(formatQty(2.3e-6, "m")).toBe("2.30 µm");
    expect(formatQty(0.02, "kg")).toBe("20.0 g");
    expect(formatQty(400e6, "Pa")).toBe("400 MPa");
    expect(formatQty(0.9997, "m")).toBe("1.00 m");
    expect(formatQty(999.7, "Hz")).toBe("1.00 kHz");
    expect(formatQty(0, "Hz")).toBe("0 Hz");
    expect(formatQty(-0.003, "s")).toBe("-3.00 ms");
    expect(formatQty(Infinity, "Hz")).toBe("∞ Hz");
    expect(formatQty(12.5, "x")).toBe("12.5 x");
    expect(formatQty(3, "")).toBe("3.00");
  });

  it("formatPct", () => {
    expect(formatPct(0.00445)).toBe("0.445 %");
    expect(formatPct(0.183)).toBe("18.3 %");
    expect(formatPct(1)).toBe("100 %");
  });
});

describe("glossary", () => {
  it("has 16 entries within the length limits", () => {
    expect(Object.keys(GLOSSARY)).toHaveLength(16);
    for (const [k, v] of Object.entries(GLOSSARY)) {
      expect(v.length, k).toBeGreaterThanOrEqual(40);
      expect(v.length, k).toBeLessThanOrEqual(260);
    }
  });
});

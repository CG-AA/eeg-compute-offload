// VA14 (criterion V2): the latency meter. docs/plans/viewer.md 4.15 and 6.1.
import { describe, expect, it } from "vitest";
import { LatencyMeter } from "../../../src/viewer/app/latency";

describe("VA14 LatencyMeter (V2)", () => {
  it("pairs a drawn revision with the newest open mark at or below it", () => {
    const m = new LatencyMeter();
    expect(m.last).toBeNull();
    expect(m.samples.length).toBe(0);
    m.mark(5, "a", 100);
    m.mark(6, "b", 110);
    m.drawn(6, 150);
    expect(m.last).toEqual({ rev: 6, controlId: "b", ms: 40 });
    expect(m.samples.length).toBe(1);

    m.drawn(7, 200);
    expect(m.last).toEqual({ rev: 6, controlId: "b", ms: 40 });
    expect(m.samples.length).toBe(1);

    m.mark(8, "c", 300);
    m.drawn(7, 350);
    expect(m.last).toEqual({ rev: 6, controlId: "b", ms: 40 });
    expect(m.samples.length).toBe(1);
    m.drawn(8, 360);
    expect(m.last?.ms).toBe(60);
    expect(m.last?.controlId).toBe("c");
    expect(m.last?.rev).toBe(8);
    expect(m.samples.length).toBe(2);
    expect(m.samples[1]).toEqual({ rev: 8, controlId: "c", ms: 60 });
  });

  it("keeps at most 50 samples, newest last", () => {
    const m = new LatencyMeter();
    for (let r = 1; r <= 60; r++) {
      m.mark(r, `x${r}`, r * 10);
      m.drawn(r, r * 10 + 5);
    }
    expect(m.samples.length).toBe(50);
    expect(m.samples[49]).toEqual({ rev: 60, controlId: "x60", ms: 5 });
    expect(m.samples[0].rev).toBe(11);
  });
});

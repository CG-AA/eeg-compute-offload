import { describe, expect, it } from "vitest";
import { LatencyMeter } from "./latency";

describe("LatencyMeter: strict start (plan K13)", () => {
  it("two marks of one revision: the earlier one (the event that made the change) is measured", () => {
    const m = new LatencyMeter();
    m.mark(18, "stick-diameter", 5053); // the slider move that changed the value
    m.mark(18, "stick-diameter", 5119); // a later mouseup that changed nothing
    m.drawn(18, 5430);
    expect(m.last).toEqual({ rev: 18, controlId: "stick-diameter", ms: 377 });
    expect(m.samples.length).toBe(1);
  });

  it("the newest revision still wins over older ones", () => {
    const m = new LatencyMeter();
    m.mark(4, "a", 0);
    m.mark(5, "b", 10);
    m.mark(5, "c", 20);
    m.drawn(5, 100);
    expect(m.last).toEqual({ rev: 5, controlId: "b", ms: 90 });
  });
});

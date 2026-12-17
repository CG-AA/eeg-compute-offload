// docs/FINAL_REVIEW.md 4, items 6 and 3.7: the modes text must be true for what is listed, and the physical overview
// must say what the simulation does not model.
import { describe, expect, it } from "vitest";
import { modeNoteText } from "./modeNote";
import { NOT_MODELLED, NOT_MODELLED_TITLE } from "./notModelled";

describe("modeNoteText", () => {
  it("does not claim one mode per population when the counts differ (default: 35 against 16)", () => {
    const rows = [...Array.from({ length: 35 }, () => ({ kind: "population" as const })), ...Array.from({ length: 253 }, () => ({ kind: "parasitic" as const }))];
    const t = modeNoteText(rows, 16, 2);
    expect(t).not.toContain("one per population");
    expect(t).toContain("288 modes: 35 of the operating machine");
    expect(t).toContain("253 parasitic");
    expect(t).toContain("16 populations");
    expect(t).toContain("Band top 22.5 Hz");
  });

  it("without a machine view: no population count is claimed", () => {
    const t = modeNoteText([{ kind: "population" }], null, 2);
    expect(t).not.toContain("populations;");
    expect(t).toContain("1 modes: 1 of the operating machine");
  });
});

describe("NOT_MODELLED", () => {
  it("lists every effect the review and the machine plan name", () => {
    const text = NOT_MODELLED.map((i) => `${i.what}: ${i.instead}`).join("\n").toLowerCase();
    for (const w of ["follower gain error", "sensor noise inside the follower loops", "joint friction and play", "piezo hysteresis", "floor vibration", "temperature", "stretch stiffening", "contact", "actuator saturation"]) {
      expect(text, w).toContain(w);
    }
    expect(NOT_MODELLED_TITLE).toMatch(/not modelled/i);
    expect(new Set(NOT_MODELLED.map((i) => i.id)).size).toBe(NOT_MODELLED.length);
  });
});

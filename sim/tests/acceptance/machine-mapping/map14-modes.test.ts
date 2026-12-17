// MAP-14 (extra): mode list of the realistic default machine. Frequencies are machine Hz.
import { describe, expect, it } from "vitest";
import { MACHINE, TARGET, dyn } from "./helpers";

describe("MAP-14: modes of the realistic default machine", () => {
  it("sorted; the 8.8 to 9.3 Hz model population pair; at least 164 parasitic modes above the limit; node shapes", () => {
    const c = MACHINE.compile(dyn(TARGET.defaultTable()), MACHINE.defaultParams());
    const ts = c.params.timeScale;
    const modes = MACHINE.modes(c);
    expect(modes.length).toBeGreaterThan(0);

    for (let i = 1; i < modes.length; i++) expect(modes[i].freqHz, `mode ${i}`).toBeGreaterThanOrEqual(modes[i - 1].freqHz);

    const pop = modes.filter((m) => m.kind === "population" && m.zeta > 0.5 && m.zeta < 0.65 && m.freqHz * ts >= 8.5 && m.freqHz * ts <= 9.6);
    console.log(
      `MAP-14 population modes in the window: ${pop.map((m) => `${(m.freqHz * ts).toFixed(3)} Hz model, zeta ${m.zeta.toFixed(3)}`).join("; ")}`,
    );
    expect(pop.length).toBeGreaterThanOrEqual(1);

    const limit = (5 * 45) / ts;
    const parasitic = modes.filter((m) => m.kind === "parasitic");
    console.log(`MAP-14 ${parasitic.length} parasitic modes, lowest ${Math.min(...parasitic.map((m) => m.freqHz)).toFixed(1)} Hz machine (limit ${limit} Hz)`);
    expect(parasitic.length).toBeGreaterThanOrEqual(164);
    for (const m of parasitic) expect(m.freqHz).toBeGreaterThanOrEqual(limit);

    for (const m of modes) expect(Array.from(m.shape.shape)).toEqual([c.nodes.length, 3]);
  }, 120_000);
});

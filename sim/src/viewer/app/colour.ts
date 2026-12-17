// Colour fields for the 3D view (docs/plans/viewer.md 4.6, decision K16).
import type { ColourField } from "../scene/types";
import type { ColourBy } from "../state/types";
import type { MachineView, PhysicalView } from "../worker/protocol";

export function colourField(by: ColourBy, machine: MachineView, physical: PhysicalView | undefined): ColourField | null {
  // a machine that could not be assembled has no loads to colour by (its stand-in reports zeros)
  if (by === "kind" || !physical || machine.block?.zero) return null;
  const loads = new Map(physical.loads.map((l) => [l.partId, l]));
  const values = new Float64Array(machine.parts.length);
  machine.parts.forEach((p, i) => {
    const l = loads.get(p.id);
    if (!l) values[i] = NaN;
    else if (by === "stress") values[i] = l.peakStress / 1e6;
    else if (by === "energy") values[i] = 0.5 * l.rmsForce * l.rmsDisplacement * 1e6;
    else values[i] = l.rmsDisplacement * 1e6;
  });
  const finite = Array.from(values).filter((v) => Number.isFinite(v));
  switch (by) {
    case "stress": {
      let allow = Infinity;
      for (const l of physical.loads) {
        const a = (l.peakStress * l.stressMargin) / 1e6;
        if (Number.isFinite(a) && a > 0) allow = Math.min(allow, a);
      }
      const f: ColourField = { label: "Peak stress (3 sigma) under random drive", unit: "MPa", values, min: 0, max: Math.max(1, ...finite), scale: "linear" };
      if (Number.isFinite(allow)) f.alarmAbove = allow;
      return f;
    }
    case "energy": {
      const pos = finite.filter((v) => v > 0);
      return {
        label: "Stored energy, approx. (0.5 x force x travel, rms)",
        unit: "uJ",
        values,
        min: pos.length ? Math.min(...pos) : 1e-6,
        max: pos.length ? Math.max(...pos) : 1,
        scale: "log",
      };
    }
    case "displacement":
      return { label: "Travel (rms) under random drive", unit: "um", values, min: 0, max: finite.length ? Math.max(...finite) : 1, scale: "linear" };
  }
}

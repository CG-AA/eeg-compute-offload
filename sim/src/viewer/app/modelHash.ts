// data-model-hash and data-measured-hash (docs/plans/viewer.md 4.11).
import { hashFloats, hashString } from "../kit/hash";
import { stableKey } from "../worker/numeric";
import type { MachineView, MeasuredView, ModesView, PhysicalView, SpectraSet, SpectraView } from "../worker/protocol";

function setHash(s: SpectraSet): string {
  const arrays = [s.csd.re, s.csd.im];
  if (s.transfer) arrays.push(s.transfer.re, s.transfer.im);
  return hashFloats(...arrays);
}

export function modelHash(r: { spectra?: SpectraView; machine?: MachineView; physical?: PhysicalView; modes?: ModesView }): string {
  const parts: string[] = [];
  if (r.spectra) {
    const e = r.spectra.error;
    parts.push(setHash(r.spectra.reference), setHash(r.spectra.machine), hashFloats([e.transfer ?? NaN, e.csd]));
  } else parts.push("-");
  if (r.machine) {
    parts.push(hashFloats(r.machine.nodes), hashString(stableKey(r.machine.parts)), hashString(stableKey(r.machine.checks)), hashString(stableKey(r.machine.buildSheet)));
  } else parts.push("-");
  parts.push(r.physical ? hashString(stableKey(r.physical.loads)) : "-");
  parts.push(r.modes ? hashString(stableKey(r.modes.modes)) : "-");
  return hashString(parts.join("|"));
}

export function measuredHash(m: MeasuredView | undefined): string {
  return m ? hashFloats(m.csd.re, m.csd.im) : "";
}

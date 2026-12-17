// Required dynamics: populations, links, drives, readout (plan 4.5). Medium-neutral hand-over to Machine.
import type { DcmTable, Link, Population } from "../../contracts";
import { DP, E_EXTRINSIC, ENDOGENOUS_INPUT_SCALE, II, KINDS, SP, SS } from "./constants";
import { TargetError } from "./errors";
import { classMask, knobsOf, knobValues } from "./knobs";
import { rates } from "./rates";
import { spectralModel } from "./spectra";
import { validateTable } from "./table";
import type { Rates, RequiredDynamicsEx } from "./types";

/** Population index of kind k in region r: 4r + k (region-major). */
export const popIndex = (r: number, k: number): number => 4 * r + k;

export function populationsOf(R: Rates): Population[] {
  const out: Population[] = [];
  for (let r = 0; r < R.n; r++) for (let k = 0; k < 4; k++) out.push({ id: `r${r + 1}.${KINDS[k]}`, region: r, kind: KINDS[k], tau: R.tau[k] });
  return out;
}

/**
 * Links in the exact order of plan 4.5: ten intrinsic links per region, then the extrinsic links for
 * c = 0..3, source ascending, target ascending, in the mask. rate0 contains the sigmoid slope and the
 * lateral factor, never exp(A): rate = rate0 * exp(knob value).
 */
export function linksOf(table: DcmTable, R: Rates): Link[] {
  const n = R.n;
  const dS = R.dS;
  const out: Link[] = [];
  for (let r = 0; r < n; r++) {
    const g = (j: number): number => R.G[r * 10 + j - 1];
    const di = R.delayIntrinsic[r];
    const intr: [number, number, number][] = [
      [SS, SS, -g(1) * dS], [SS, II, -g(3) * dS], [SS, SP, -g(2) * dS],
      [SP, SS, +g(8) * dS], [SP, SP, -g(7) * dS],
      [II, SS, +g(5) * dS], [II, DP, +g(6) * dS], [II, II, -g(4) * dS],
      [DP, DP, -g(10) * dS], [DP, II, -g(9) * dS],
    ];
    for (const [kt, ks, rate0] of intr) {
      const self = kt === ks;
      out.push({ target: popIndex(r, kt), source: popIndex(r, ks), rate0, delay: self ? 0 : di, kind: self ? "self" : "intrinsic" });
    }
  }
  const spec = [
    { tk: SS, sk: SP, sign: +1 }, // A{1} forward sp -> ss
    { tk: DP, sk: SP, sign: +1 }, // A{2} forward sp -> dp
    { tk: SP, sk: DP, sign: -1 }, // A{3} backward dp -> sp
    { tk: II, sk: DP, sign: -1 }, // A{4} backward dp -> ii
  ];
  let knob = 0;
  for (let c = 0; c < 4; c++) {
    const mask = classMask(table, c);
    for (let s = 0; s < n; s++) {
      for (let t = 0; t < n; t++) {
        if (!mask[t][s]) continue;
        const rate0 = (spec[c].sign * E_EXTRINSIC[c] * dS) / R.lateral[c][t * n + s];
        out.push({ target: popIndex(t, spec[c].tk), source: popIndex(s, spec[c].sk), rate0, delay: R.delayExtrinsic[t * n + s], kind: "extrinsic", knob: knob++ });
      }
    }
  }
  return out;
}

/** RequiredDynamics for "none", "lag" and "pure"; "spm" throws unsupported-delay-model. */
export function requiredDynamics(table: DcmTable): RequiredDynamicsEx {
  validateTable(table);
  if (table.delayModel === "spm") {
    throw new TargetError("unsupported-delay-model", 'requiredDynamics is defined for delay models "none", "lag" and "pure"; "spm" is a dense operator no sparse machine realises');
  }
  const n = table.regions.length;
  for (let r = 0; r < n; r++) {
    for (let k = 0; k < 4; k++) {
      if (table.J[r][2 * k + 1] !== 0) throw new TargetError("readout-not-voltage", `J[${r}][${2 * k + 1}] weights a current state; the readout must use voltages only`);
    }
  }
  const R = rates(table);
  const readout: { region: number; population: number; weight: number }[] = [];
  for (let r = 0; r < n; r++) {
    for (let k = 0; k < 4; k++) {
      const w = table.J[r][2 * k];
      if (w !== 0) readout.push({ region: r, population: popIndex(r, k), weight: w });
    }
  }
  return {
    regions: [...table.regions],
    populations: populationsOf(R),
    links: linksOf(table, R),
    drives: Array.from({ length: n }, (_, r) => ({ region: r, target: popIndex(r, SS), gain: ENDOGENOUS_INPUT_SCALE })),
    readout,
    leadfield: table.L.map((row) => [...row]),
    knobs: knobsOf(table),
    knobValues: Array.from(knobValues(table)),
    delayModel: table.delayModel,
    spectra: spectralModel(table),
  };
}

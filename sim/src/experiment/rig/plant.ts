// The virtual rig as a Plant (docs/plans/experiment.md, sections 3.4, 4.2, 4.3; D1 to D6).
// Reads from the contraption only c.knobs, c.dynamics.regions, c.dynamics.leadfield and c.dynamics.spectra.
import type { CTensor, Contraption, Csd, RigConfig } from "../../contracts";
import { createRng } from "../../foundation";
import { csdFromTransfer, noiseLayout, runMultisine, runNoiseRecord, welchAverages } from "./measure";
import type { MeasureSetup } from "./measure";
import { RigError } from "./types";
import type { Rig, RigDeps, RigDiagnostics, RigExtras } from "./types";

/** The default rig: 125 Hz, 120 s, sensor noise 4e-5 model volts (80 dB below the 0.4 V region signal), Welch. */
export function defaultRig(): RigConfig {
  return { fs: 125, duration: 120, sensorNoise: 4e-5, driveLevel: 1, estimator: "welch", marOrder: 8, seed: 1 };
}

/** Default extras for a rig configuration. `rig.drive`, if present, sets the drive mode. */
export function defaultRigExtras(rig: RigConfig): RigExtras {
  const fs = rig.fs;
  return {
    drive: rig.drive ?? "noise",
    oversample: Math.max(1, Math.ceil(1000 / fs)),
    hold: "foh",
    settleSeconds: 2,
    settlePeriods: 2,
    band: [0.5, 1.5, Math.min(47, 0.376 * fs), Math.min(55, 0.44 * fs)],
    maxBlockSeconds: 512,
    addModelNoise: true,
    applyLeadfield: true,
    replayDrive: true,
    freshSensorNoise: true,
  };
}

/** Length of the Welch segment the frequency check allows for [s] (the estimators' 2 s windows). */
const SEGMENT_SECONDS = 2;

function bad(message: string): never {
  throw new RigError("bad-config", `experiment.rig: ${message}`);
}

function checkConfig(rig: RigConfig, x: RigExtras): void {
  const finitePos = (v: number): boolean => typeof v === "number" && Number.isFinite(v) && v > 0;
  if (!finitePos(rig.fs)) bad(`fs must be finite and > 0, got ${rig.fs}`);
  if (!finitePos(rig.duration)) bad(`duration must be finite and > 0, got ${rig.duration}`);
  if (!(Number.isFinite(rig.sensorNoise) && rig.sensorNoise >= 0)) bad(`sensorNoise must be finite and >= 0, got ${rig.sensorNoise}`);
  if (!finitePos(rig.driveLevel)) bad(`driveLevel must be finite and > 0, got ${rig.driveLevel}`);
  if (rig.estimator !== "welch" && rig.estimator !== "mar") bad(`estimator must be "welch" or "mar", got ${String(rig.estimator)}`);
  if (!(Number.isInteger(rig.marOrder) && rig.marOrder >= 1)) bad(`marOrder must be an integer >= 1, got ${rig.marOrder}`);
  if (!(Number.isInteger(rig.seed) && rig.seed >= 0 && rig.seed <= Number.MAX_SAFE_INTEGER)) bad(`seed must be an integer >= 0, got ${rig.seed}`);
  if (rig.drive !== undefined && rig.drive !== "noise" && rig.drive !== "multisine") bad(`drive must be "noise" or "multisine", got ${String(rig.drive)}`);
  if (x.drive !== "noise" && x.drive !== "multisine") bad(`extras.drive must be "noise" or "multisine", got ${String(x.drive)}`);
  if (x.hold !== "foh" && x.hold !== "zoh") bad(`extras.hold must be "foh" or "zoh", got ${String(x.hold)}`);
  if (!(Number.isInteger(x.oversample) && x.oversample >= 1)) bad(`extras.oversample must be an integer >= 1, got ${x.oversample}`);
  if (!(Number.isFinite(x.settleSeconds) && x.settleSeconds >= 0)) bad(`extras.settleSeconds must be finite and >= 0, got ${x.settleSeconds}`);
  if (!(Number.isInteger(x.settlePeriods) && x.settlePeriods >= 0)) bad(`extras.settlePeriods must be an integer >= 0, got ${x.settlePeriods}`);
  if (!finitePos(x.maxBlockSeconds)) bad(`extras.maxBlockSeconds must be finite and > 0, got ${x.maxBlockSeconds}`);
  const b = x.band;
  if (!Array.isArray(b) || b.length !== 4 || !b.every((v) => Number.isFinite(v)) || !(b[0] >= 0 && b[0] < b[1] && b[1] <= b[2] && b[2] < b[3]))
    bad(`extras.band must be four finite numbers 0 <= b0 < b1 <= b2 < b3, got [${String(b)}]`);
  if (!(b[3] < rig.fs / 2)) bad(`extras.band ends at ${b[3]} Hz, which is not below fs / 2 = ${rig.fs / 2} Hz`);
  if (!x.applyLeadfield && x.addModelNoise)
    bad("applyLeadfield false leaves no output modes, so addModelNoise must be false as well (channel noise belongs to modes)");
}

function sameBits(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

function copyCsd(s: Csd): Csd {
  return { freqs: Float64Array.from(s.freqs), data: copyTensor(s.data) };
}

function copyTensor(t: CTensor): CTensor {
  return { shape: [...t.shape], re: Float64Array.from(t.re), im: Float64Array.from(t.im) };
}

/** S_modes = L S L^T for a real lead field L [M][R] and region CSDs [F, R, R]. */
function applyLeadfield(S: CTensor, L: readonly (readonly number[])[]): CTensor {
  const [F, R] = S.shape;
  const M = L.length;
  const re = new Float64Array(F * M * M);
  const im = new Float64Array(F * M * M);
  const tr = new Float64Array(M * R);
  const ti = new Float64Array(M * R);
  for (let f = 0; f < F; f++) {
    const o = f * R * R;
    // tmp = L S   [M, R]
    tr.fill(0);
    ti.fill(0);
    for (let m = 0; m < M; m++)
      for (let a = 0; a < R; a++) {
        const l = L[m][a];
        if (l === 0) continue;
        for (let b = 0; b < R; b++) {
          tr[m * R + b] += l * S.re[o + a * R + b];
          ti[m * R + b] += l * S.im[o + a * R + b];
        }
      }
    // out = tmp L^T   [M, M]
    for (let m = 0; m < M; m++)
      for (let n = 0; n < M; n++) {
        let sr = 0;
        let si = 0;
        for (let b = 0; b < R; b++) {
          const l = L[n][b];
          sr += tr[m * R + b] * l;
          si += ti[m * R + b] * l;
        }
        re[f * M * M + m * M + n] = sr;
        im[f * M * M + m * M + n] = si;
      }
  }
  return { shape: [F, M, M], re, im };
}

/**
 * The machine as a measuring rig. Knobs start at the prior means. `csd` runs a time simulation through
 * deps.simulate; the last result of each kind of measurement is cached by the bytes of (knobs, freqs).
 */
export function createRig(c: Contraption, rig: RigConfig, deps: RigDeps, extras?: Partial<RigExtras>): Rig {
  if (!rig || typeof rig !== "object") bad("a rig configuration is required");
  const x: RigExtras = defaultRigExtras(rig);
  // Keys given as undefined keep their defaults.
  for (const [key, value] of Object.entries(extras ?? {})) if (value !== undefined) (x as unknown as Record<string, unknown>)[key] = value;
  if (Array.isArray(x.band)) x.band = [...x.band] as unknown as RigExtras["band"];
  checkConfig(rig, x);
  const frozenExtras: RigExtras = Object.freeze({ ...x, band: Object.freeze([...x.band]) as unknown as RigExtras["band"] });
  const config: RigConfig = Object.freeze({ ...rig, drive: frozenExtras.drive });

  const dyn = c.dynamics;
  const knobs = c.knobs;
  const R = dyn.regions.length;
  if (R < 1) bad("the contraption has no regions");
  const L = dyn.leadfield;
  if (frozenExtras.applyLeadfield) {
    if (!Array.isArray(L) || L.length < 1) bad("the contraption has no lead field");
    L.forEach((row, m) => {
      if (row.length !== R) bad(`lead field row ${m + 1} has ${row.length} entries, expected ${R} (one per region)`);
    });
  }
  const M = frozenExtras.applyLeadfield ? L.length : R;
  const fs = config.fs;
  const dt = 1 / (fs * frozenExtras.oversample);
  const setup: MeasureSetup = {
    c,
    config,
    extras: frozenExtras,
    deps,
    R,
    root: createRng(config.seed),
    dt,
    spectra: dyn.spectra,
    driveCache: new Map(),
  };

  let current = Float64Array.from(knobs.map((k) => k.priorMean));
  const diagnostics: RigDiagnostics = { evaluations: 0, steps: 0, simulatedSeconds: 0, last: null };
  type Kind = "csd" | "region" | "transfer";
  const cache = new Map<Kind, { knobs: Float64Array; freqs: Float64Array; value: Csd | CTensor }>();

  const checkFreqs = (freqs: ArrayLike<number>): Float64Array => {
    const fq = Float64Array.from(freqs);
    if (fq.length < 1) throw new RigError("bad-frequency", "experiment.rig: no frequencies requested");
    for (const f of fq) if (!Number.isFinite(f) || f <= 0) throw new RigError("bad-frequency", `experiment.rig: frequency ${f} Hz is not finite and > 0`);
    return fq;
  };

  const lookup = (kind: Kind, fq: Float64Array): Csd | CTensor | undefined => {
    const hit = cache.get(kind);
    if (hit && sameBits(hit.knobs, current) && sameBits(hit.freqs, fq)) return hit.value;
    return undefined;
  };

  const store = (kind: Kind, fq: Float64Array, value: Csd | CTensor): void => {
    cache.set(kind, { knobs: Float64Array.from(current), freqs: Float64Array.from(fq), value });
  };

  const account = (steps: number): void => {
    diagnostics.steps += steps;
    diagnostics.simulatedSeconds += steps * dt;
  };

  /** Noise mode, section 4.2 steps 1 to 7: averaged estimate divided by driveLevel, [F, M', M'] (lead field optional). */
  const measureNoise = (fq: Float64Array, leadfield: boolean): CTensor => {
    const b = frozenExtras.band;
    const lo = b[1] + 2 / SEGMENT_SECONDS;
    const hi = b[2] - 2 / SEGMENT_SECONDS;
    let fmax = 0;
    for (const f of fq) {
      if (f < lo - 1e-12 || f > hi + 1e-12)
        throw new RigError("bad-frequency", `experiment.rig: frequency ${f} Hz lies outside [${lo}, ${hi}] Hz, the drive band less the Welch main lobe`);
      fmax = Math.max(fmax, f);
    }
    if (fs < 2.3 * fmax) bad(`fs = ${fs} Hz is below 2.3 times the highest requested frequency ${fmax} Hz`);
    const layout = noiseLayout(config, frozenExtras);
    const e = diagnostics.evaluations++;
    const F = fq.length;
    const Q = leadfield ? M : R;
    const acc: CTensor = { shape: [F, Q, Q], re: new Float64Array(F * Q * Q), im: new Float64Array(F * Q * Q) };
    const sumSq = new Float64Array(R);
    const peak = new Float64Array(R);
    for (let blk = 0; blk < layout.blocks; blk++) {
      const rec = runNoiseRecord(setup, layout, current, e, blk);
      account(rec.steps);
      for (let r = 0; r < R; r++)
        for (const v of rec.clean[r]) {
          sumSq[r] += v * v;
          if (Math.abs(v) > peak[r]) peak[r] = Math.abs(v);
        }
      let z = rec.signals;
      if (leadfield) {
        z = L.map((row) => {
          const out = new Float64Array(layout.samplesPerBlock);
          row.forEach((l, r) => {
            if (l === 0) return;
            const y = rec.signals[r];
            for (let j = 0; j < out.length; j++) out[j] += l * y[j];
          });
          return out;
        });
      }
      const est = deps.estimate(z, fs, fq, { estimator: config.estimator, marOrder: config.marOrder });
      const sh = est.data.shape;
      if (sh.length !== 3 || sh[0] !== F || sh[1] !== Q || sh[2] !== Q)
        bad(`the estimator returned shape [${sh.join(", ")}], expected [${F}, ${Q}, ${Q}]`);
      for (let i = 0; i < acc.re.length; i++) {
        acc.re[i] += est.data.re[i];
        acc.im[i] += est.data.im[i];
      }
    }
    const s = 1 / (layout.blocks * config.driveLevel);
    for (let i = 0; i < acc.re.length; i++) {
      acc.re[i] *= s;
      acc.im[i] *= s;
    }
    const n = layout.blocks * layout.samplesPerBlock;
    const welch = config.estimator === "welch" ? welchAverages(layout.samplesPerBlock, fs) : undefined;
    diagnostics.last = {
      drive: "noise",
      blocks: layout.blocks,
      ...(welch ? { segments: welch.segments * layout.blocks, effectiveAverages: welch.effectiveAverages * layout.blocks } : {}),
      rmsRegion: Array.from(sumSq, (v) => Math.sqrt(v / n)),
      peakRegion: Array.from(peak),
      sensorFloor: config.sensorNoise ** 2 / (fs * config.driveLevel),
    };
    return acc;
  };

  /** Multisine mode: measured transfer [F, R, R]. */
  const measureTransfer = (fq: Float64Array): CTensor => {
    const e = diagnostics.evaluations++;
    const res = runMultisine(setup, current, e, fq);
    account(res.steps);
    diagnostics.last = {
      drive: "multisine",
      blocks: R,
      periods: res.periods,
      periodSeconds: res.periodSeconds,
      rmsRegion: res.rmsRegion,
      peakRegion: res.peakRegion,
      ...(res.periodicityError !== undefined ? { periodicityError: res.periodicityError } : {}),
      sensorFloor: (R * config.sensorNoise ** 2) / (res.periods * fs * config.driveLevel),
    };
    return res.transfer;
  };

  /** Neural CSD in region space [F, R, R]. */
  const neuralRegion = (fq: Float64Array): CTensor =>
    frozenExtras.drive === "multisine" ? csdFromTransfer(measureTransfer(fq), fq, dyn.spectra) : measureNoise(fq, false);

  const addModelNoise = (S: CTensor, fq: Float64Array): void => {
    const [F, Q] = S.shape;
    for (let f = 0; f < F; f++) {
      const gn = dyn.spectra.noiseCommon(fq[f]);
      for (let i = 0; i < Q; i++) {
        for (let j = 0; j < Q; j++) S.re[f * Q * Q + i * Q + j] += gn;
        S.re[f * Q * Q + i * Q + i] += dyn.spectra.noiseSpecific(fq[f], i);
      }
    }
  };

  const measureCsd = (fq: Float64Array): CTensor => {
    let S: CTensor;
    if (frozenExtras.drive === "multisine") {
      const region = csdFromTransfer(measureTransfer(fq), fq, dyn.spectra);
      S = frozenExtras.applyLeadfield ? applyLeadfield(region, L) : region;
    } else {
      S = measureNoise(fq, frozenExtras.applyLeadfield);
    }
    if (frozenExtras.addModelNoise) addModelNoise(S, fq);
    return S;
  };

  const plant: Rig = {
    name: `rig(${frozenExtras.drive})`,
    knobs,
    outputs: M,
    config,
    extras: frozenExtras,
    get diagnostics() {
      return diagnostics;
    },
    getKnobs: () => Float64Array.from(current),
    setKnobs(values: ArrayLike<number>) {
      if (!values || values.length !== knobs.length)
        throw new RigError("bad-config", `experiment.rig: setKnobs needs ${knobs.length} values, got ${values?.length}`);
      const v = Float64Array.from(values);
      for (let k = 0; k < v.length; k++)
        if (!Number.isFinite(v[k])) throw new RigError("bad-config", `experiment.rig: knob ${knobs[k].id} must be finite, got ${v[k]}`);
      current = v;
    },
    async csd(freqs: ArrayLike<number>): Promise<Csd> {
      const fq = checkFreqs(freqs);
      const hit = lookup("csd", fq) as Csd | undefined;
      if (hit) return copyCsd(hit);
      const out: Csd = { freqs: fq, data: measureCsd(fq) };
      store("csd", fq, out);
      return copyCsd(out);
    },
    async regionCsd(freqs: ArrayLike<number>): Promise<Csd> {
      const fq = checkFreqs(freqs);
      const hit = lookup("region", fq) as Csd | undefined;
      if (hit) return copyCsd(hit);
      const out: Csd = { freqs: fq, data: neuralRegion(fq) };
      store("region", fq, out);
      return copyCsd(out);
    },
    async measuredTransfer(freqs: ArrayLike<number>): Promise<CTensor> {
      if (frozenExtras.drive !== "multisine") bad("measuredTransfer needs the multisine drive (extras.drive or RigConfig.drive)");
      const fq = checkFreqs(freqs);
      const hit = lookup("transfer", fq) as CTensor | undefined;
      if (hit) return copyTensor(hit);
      const T = measureTransfer(fq);
      store("transfer", fq, T);
      return copyTensor(T);
    },
    record() {
      if (frozenExtras.drive !== "noise") bad("record needs the noise drive");
      const layout = noiseLayout(config, frozenExtras);
      const e = diagnostics.evaluations++;
      const rec = runNoiseRecord(setup, layout, current, e, 0);
      account(rec.steps);
      const os = frozenExtras.oversample;
      const drive = rec.drive.map((u) => {
        const out = new Float64Array(layout.samplesPerBlock);
        for (let j = 0; j < out.length; j++) out[j] = u[layout.settleSteps + j * os];
        return out;
      });
      let sum2 = 0;
      diagnostics.last = {
        drive: "noise",
        blocks: 1,
        rmsRegion: rec.clean.map((y) => {
          sum2 = 0;
          for (const v of y) sum2 += v * v;
          return Math.sqrt(sum2 / y.length);
        }),
        peakRegion: rec.clean.map((y) => y.reduce((m, v) => Math.max(m, Math.abs(v)), 0)),
        sensorFloor: config.sensorNoise ** 2 / (fs * config.driveLevel),
      };
      return { fs, signals: rec.signals, drive };
    },
  };
  return plant;
}

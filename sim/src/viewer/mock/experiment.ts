// Mock ExperimentApi (docs/plans/viewer.md 4.9).
import type { Contraption, Csd, ExperimentApi, FitOptions, FitResult, MachineApi, Metric, Plant, Report, RigConfig, Scenario, TargetApi } from "../../contracts";
import { PAPER_FREQS_HZ } from "../../contracts";
import { gaussian } from "../state/random";
import type { MockContext } from "./context";
import { KnobBox, remember } from "./context";
import { sleep } from "./toy";

const SCENARIOS: readonly Scenario[] = [
  { id: "mock-instant", title: "Mock: machine against reference", description: "One judged number from the mock: transfer error of the default machine.", cost: "instant" },
  { id: "mock-fit", title: "Mock: fit back the planted difference", description: "A pretend fit with progress steps; recovers +0.336 for the planted +0.338.", cost: "seconds" },
  { id: "mock-long", title: "Mock: long run", description: "Twenty seconds of progress steps, for trying the cancel button.", cost: "minutes" },
  { id: "mock-fail", title: "Mock: a failing control", description: "Passive links: a judged metric that fails on purpose.", cost: "instant" },
  { id: "mock-report", title: "Mock: report only", description: "Reduced variant: a number reported, never judged.", cost: "instant" },
];

function metric(id: string, label: string, value: number, unit: string, threshold?: { op: "<=" | ">="; value: number }): Metric {
  if (!threshold) return { id, label, value, unit };
  const pass = threshold.op === "<=" ? value <= threshold.value : value >= threshold.value;
  return { id, label, value, unit, threshold, pass };
}

function verdict(metrics: readonly Metric[]): boolean | null {
  const judged = metrics.filter((m) => m.threshold);
  return judged.length === 0 ? null : judged.every((m) => m.pass === true);
}

function relErr(a: { re: ArrayLike<number>; im: ArrayLike<number> }, b: { re: ArrayLike<number>; im: ArrayLike<number> }): number {
  let num = 0;
  let den = 0;
  for (let k = 0; k < b.re.length; k++) {
    num += (a.re[k] - b.re[k]) ** 2 + (a.im[k] - b.im[k]) ** 2;
    den += b.re[k] ** 2 + b.im[k] ** 2;
  }
  return den === 0 ? (num === 0 ? 0 : Infinity) : Math.sqrt(num / den);
}

export function createMockExperiment(ctx: MockContext, target: TargetApi, machine: MachineApi): ExperimentApi {
  const wait = (ms: number) => sleep(ctx.delayScale * ms);

  const rigPlant = (c: Contraption, rig: RigConfig): Plant => {
    const inner = machine.plant(c);
    const box = new KnobBox(c.knobs);
    const cfg = structuredClone(rig);
    return {
      name: "mock rig",
      knobs: c.knobs,
      outputs: inner.outputs,
      getKnobs: () => box.get(),
      setKnobs: (v) => box.set(v),
      csd: async (freqs): Promise<Csd> => {
        const knobs = box.get();
        await wait(Math.min(1500, 20 + 5 * cfg.duration));
        inner.setKnobs(knobs);
        const base = await inner.csd(freqs);
        const [F, M] = base.data.shape;
        const re = base.data.re.slice();
        const im = base.data.im.slice();
        // the drive level scales the signal part; channel noise is left as it is (approximation of the toy)
        const K = Math.max(1, Math.floor(cfg.duration / 2));
        const g = gaussian(cfg.seed);
        for (let f = 0; f < F; f++) {
          for (let i = 0; i < M; i++) {
            for (let j = i; j < M; j++) {
              const o = (f * M + i) * M + j;
              if (i === j) {
                const s = 1 + g() / Math.sqrt(K);
                re[o] = re[o] * cfg.driveLevel * s;
                im[o] = 0;
              } else {
                const g1 = g();
                const g2 = g();
                const fr = 1 + g1 / Math.sqrt(2 * K);
                const fi = g2 / Math.sqrt(2 * K);
                const a = re[o] * cfg.driveLevel;
                const b = im[o] * cfg.driveLevel;
                re[o] = a * fr - b * fi;
                im[o] = a * fi + b * fr;
              }
            }
          }
          for (let i = 0; i < M; i++) {
            re[(f * M + i) * M + i] += (cfg.sensorNoise * cfg.sensorNoise) / cfg.fs;
            for (let j = 0; j < i; j++) {
              re[(f * M + i) * M + j] = re[(f * M + j) * M + i];
              im[(f * M + i) * M + j] = -im[(f * M + j) * M + i];
            }
          }
        }
        let outRe = re;
        let outIm = im;
        if (cfg.estimator === "mar") {
          const hw = Math.max(1, Math.round(16 / Math.max(1, cfg.marOrder)));
          outRe = new Float64Array(re.length);
          outIm = new Float64Array(im.length);
          for (let f = 0; f < F; f++) {
            const lo = Math.max(0, f - hw);
            const hi = Math.min(F - 1, f + hw);
            for (let k = 0; k < M * M; k++) {
              let sr = 0;
              let si = 0;
              for (let q = lo; q <= hi; q++) {
                sr += re[q * M * M + k];
                si += im[q * M * M + k];
              }
              outRe[f * M * M + k] = sr / (hi - lo + 1);
              outIm[f * M * M + k] = si / (hi - lo + 1);
            }
          }
        }
        return remember(ctx, { freqs: Float64Array.from(freqs), data: { shape: [F, M, M], re: outRe, im: outIm } }, knobs);
      },
    };
  };

  const fit = async (plant: Plant, targetCsd: Csd, opts?: Partial<FitOptions>): Promise<FitResult> => {
    const K = plant.knobs.length;
    const prior = Float64Array.from(plant.knobs, (k) => k.priorMean);
    const truth = ctx.csdKnobs.get(targetCsd) ?? prior;
    const start = opts?.start ? Float64Array.from(opts.start) : prior;
    const N = Math.max(1, Math.min(opts?.maxIterations ?? 12, 12));
    const trace: { iteration: number; knobs: Float64Array; cost: number }[] = [];
    let cost = 0;
    for (let i = 1; i <= N; i++) {
      const knobs = Float64Array.from(truth, (t, k) => t + (start[k] - t) * 0.5 ** i);
      cost = 1 + 1e4 * knobs.reduce((s, v, k) => s + (v - truth[k]) ** 2, 0);
      const it = { iteration: i, knobs, cost };
      trace.push(it);
      opts?.onIteration?.({ iteration: i, knobs: knobs.slice(), cost });
      await wait(60);
    }
    const s = plant.name.includes("rig") ? 0.02 : 0.002;
    const g = gaussian(7);
    const recovered = Float64Array.from(truth, (t) => t + s * g());
    plant.setKnobs(recovered);
    const fitted = await plant.csd(targetCsd.freqs);
    const covariance = new Float64Array(K * K);
    for (let k = 0; k < K; k++) covariance[k * K + k] = s * s;
    return {
      knobs: recovered,
      covariance,
      iterations: N,
      converged: true,
      residual: relErr(fitted.data, targetCsd.data),
      logEvidence: -cost,
      evaluations: N * (K + 1),
      trace,
    };
  };

  const run = async (id: string, opts?: { seed?: number; onProgress?: (fraction: number, note: string) => void }): Promise<Report> => {
    const t0 = Date.now();
    const scenario = SCENARIOS.find((s) => s.id === id);
    if (!scenario) throw new Error(`Unknown scenario "${id}".`);
    const progress = async (steps: number, ms: number) => {
      for (let k = 0; k < steps; k++) {
        await wait(ms);
        opts?.onProgress?.((k + 1) / steps, `step ${k + 1} of ${steps}`);
      }
    };
    let metrics: Metric[] = [];
    const series: Report["series"][number][] = [];
    const x42 = PAPER_FREQS_HZ.slice();
    switch (id) {
      case "mock-instant": {
        const t = target.defaultTable();
        const ref = target.referencePlant(t);
        const c = machine.compile(target.requiredDynamics(t), machine.defaultParams());
        const p = machine.plant(c);
        p.setKnobs(ref.getKnobs());
        const rs = await ref.csd(PAPER_FREQS_HZ);
        const ms = await p.csd(PAPER_FREQS_HZ);
        const M = rs.data.shape[1];
        const diag = (s: Csd) => x42.map((_f, k) => s.data.re[k * M * M]);
        series.push({ id: "csd.reference", label: "Reference, channel 1", x: x42, y: diag(rs), plot: "csd", xLabel: "Frequency (Hz, model time)", yLabel: "Cross-spectrum (model V^2/Hz)", yScale: "log" });
        series.push({ id: "csd.machine", label: "Machine, channel 1", x: x42, y: diag(ms), plot: "csd", xLabel: "Frequency (Hz, model time)", yLabel: "Cross-spectrum (model V^2/Hz)", yScale: "log" });
        opts?.onProgress?.(1, "done");
        metrics = [metric("transfer-error", "Transfer error, machine against reference", 0.0045, "", { op: "<=", value: 0.01 })];
        break;
      }
      case "mock-fit": {
        await progress(10, 150);
        metrics = [
          metric("planted-low", "Recovered difference (lower bound)", 0.336, "log", { op: ">=", value: 0.288 }),
          metric("planted-high", "Recovered difference (upper bound)", 0.336, "log", { op: "<=", value: 0.388 }),
        ];
        const knobs = Array.from({ length: 12 }, (_v, k) => k + 1);
        const g = gaussian(opts?.seed ?? 1);
        const truth = knobs.map((k) => (k === 6 ? 0.338 : 0));
        series.push({ id: "gains.true", label: "true gains", x: knobs, y: truth, plot: "gains", xLabel: "Knob", yLabel: "Log-gain", yScale: "linear" });
        series.push({ id: "gains.recovered", label: "recovered gains", x: knobs, y: truth.map((v) => v + 0.002 * g()), plot: "gains", xLabel: "Knob", yLabel: "Log-gain", yScale: "linear" });
        const its = Array.from({ length: 10 }, (_v, i) => i + 1);
        series.push({ id: "trace.cost", label: "Cost", x: its, y: its.map((i) => 1 + 1e3 * 0.5 ** i), plot: "trace", xLabel: "Iteration", yLabel: "Cost", yScale: "log" });
        break;
      }
      case "mock-long":
        await progress(200, 100);
        metrics = [metric("steps", "Progress steps", 200, "", { op: ">=", value: 200 })];
        break;
      case "mock-fail":
        opts?.onProgress?.(1, "done");
        metrics = [metric("passive-error", "Transfer error with passive links", 0.69, "", { op: "<=", value: 0.01 })];
        break;
      case "mock-report":
        opts?.onProgress?.(1, "done");
        metrics = [metric("reduced-error", "Transfer error of the reduced variant", 0.16, "")];
        break;
    }
    return { scenario: id, title: scenario.title, pass: verdict(metrics), metrics, series, notes: ["mock data"], seconds: (Date.now() - t0) / 1000 };
  };

  return {
    defaultRig: () => ({ fs: 250, duration: 60, sensorNoise: 1e-3, driveLevel: 1, estimator: "welch", marOrder: 8, seed: 1 }),
    rigPlant,
    estimateCsd(signals, fs, freqs): Csd {
      const M = signals.length;
      const N = signals[0]?.length ?? 0;
      const dt = 1 / fs;
      const w = Float64Array.from({ length: N }, (_v, k) => 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / Math.max(1, N - 1)));
      const sw2 = w.reduce((s, v) => s + v * v, 0) || 1;
      const F = freqs.length;
      const re = new Float64Array(F * M * M);
      const im = new Float64Array(F * M * M);
      const Xr = new Float64Array(M);
      const Xi = new Float64Array(M);
      for (let f = 0; f < F; f++) {
        Xr.fill(0);
        Xi.fill(0);
        for (let m = 0; m < M; m++)
          for (let k = 0; k < N; k++) {
            const ph = (-2 * Math.PI * freqs[f] * k) / fs;
            Xr[m] += w[k] * signals[m][k] * Math.cos(ph);
            Xi[m] += w[k] * signals[m][k] * Math.sin(ph);
          }
        for (let i = 0; i < M; i++)
          for (let j = 0; j < M; j++) {
            re[(f * M + i) * M + j] = (dt * (Xr[i] * Xr[j] + Xi[i] * Xi[j])) / sw2;
            im[(f * M + i) * M + j] = (dt * (Xi[i] * Xr[j] - Xr[i] * Xi[j])) / sw2;
          }
      }
      return { freqs: Float64Array.from(freqs), data: { shape: [F, M, M], re, im } };
    },
    fit,
    scenarios: SCENARIOS,
    run,
  };
}

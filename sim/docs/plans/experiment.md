# Experiment plan (`src/experiment/`)

Category 4 of `docs/GRAND_PLAN.md` (L4 to L5). Review unit: `experiment`. Four work packages: `exp-spectral`, `exp-rig`, `exp-fit` (parallel, each needs only `foundation`) and `exp-scenarios` (after the three; needs `target`, `machine-mechanics`, `machine-mapping`).
All paths are relative to `sim/` unless they start with `/`.

Written 2026-12-17 against the frozen contracts in `src/contracts/`, and read against `docs/plans/foundation.md` (section 0) and `docs/plans/target.md` (sections 2 and 3), and `docs/plans/machine.md` (section 1.3 "Conventions", 4.3, 4.8, 4.9, 4.13, 4.15), which existed when this was written. Where this plan relies on a statement of another plan it says which.

Numbers marked **measured** were computed while planning with throw-away numpy scripts built on `oracle/spike/spike.py` (a lumped lag-model machine: `machine(lag_as_delay=True, damper_trim=False, stick_gain=2)`, 20 g per population, `L = 10 I`, 42 bins). They are listed in Appendix A. They are estimates for the real machine, not thresholds, unless a threshold says so.

**Standing note (grand plan, section 2).** Every report this category writes starts with: *"Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model."* It is the constant `DISCLAIMER`.

---

## 1. Scope and boundaries

### In scope

- `ExperimentApi` from `src/contracts/experiment.ts`, exported as the object `experiment` from `src/experiment/index.ts`.
- **Spectrum estimators**: Welch, and the order-8 multivariate autoregressive (MAR) estimator of the EEG pipeline, both scaled to `units.ts` rule 6.
- **Virtual rig** as a `Plant`: drive synthesis, time simulation through `MachineApi.simulate`, sensor noise, sampling, lead field, spectrum estimate, model channel noise.
- **Fit-back**: finite-difference Gauss-Newton with Gaussian priors, Laplace covariance, log evidence, fixed or estimated noise level.
- **Calibration** of a plant against the digital reference at one table.
- **Identifiability** (singular values of the sensitivity of the CSD to the knobs).
- **Scenarios** (15), reports, and the command-line runner `src/experiment/cli.ts`.

### Out of scope

- Any physics of the machine (Machine). Any DCM equation (Target). Any drawing (Viewer).
- Fitting anything other than the plant's knobs. SPM fits about 179 parameters per recording; here only the extrinsic gains are knobs and every other parameter is held at the table's value. Parity claims are for that 12-knob problem (risk R7).
- Stage 01 of the pipeline on real EEG, PEB, prediction.

### Imports allowed

`../contracts` (types and constants), `../foundation`, `../target`, `../machine` (each only through its `index.ts`; lint enforces it). Only **one file**, `src/experiment/deps.ts`, imports `target` and `machine`. `exp-spectral`, `exp-rig` and `exp-fit` import only contracts and foundation, so they can be built and unit-tested before Target and Machine exist.

No file under `src/experiment/` except `cli.ts` imports a Node built-in: everything else must run in a Web Worker.

### Names used from other categories (check against the real `index.ts` before coding)

- Foundation (flat exports, `docs/plans/foundation.md` section 0): `createRng`, `Rng.fork/normal/uniform/fillNormal`, `createFft`, `irfft`, `nextPow2`, `getWindow`, `rmat`, `solve`, `inv`, `slogdet`, `cholesky`, `lstsq`, `svd`, `singularValues`, `eigSym`, `ctensor`, `cinv`, `cmatmul`, `cadjoint`, `relativeError`, `levenbergMarquardtAsync`, `linearFit`, `c2d`, `matvec`, `freqResponse` (the last three only in unit-test helpers).
- Target (`docs/plans/target.md` section 3): `target.defaultTable`, `target.knobsOf`, `target.requiredDynamics`, `target.referencePlant`, `target.extras.withLeadfield`, `target.extras.syntheticLeadfield`, `target.extras.stability`, `target.extras.delayGaps`, `target.extras.noiseShare`. Knob ids are `"A<class>[<target><-<source>]"`, 1-based; the planted knob is `"A2[3<-4]"`.
- Machine (`docs/plans/machine.md` section 1.1: `export const machine: MachineApi`): `machine.defaultParams`, `machine.compile`, `machine.plant`, `machine.simulate`, `machine.modes`. If a name differs, only `deps.ts` changes.

If a foundation function named here is missing or differs, write a private helper in your own package and report it; do not edit foundation.

---

## 2. Key decisions

### D1. Channel noise `Gn`, `Gs` is added digitally; the rig measures only the neural part

The model CSD is `S = T diag(Gu) T^H + Gn * ones + diag(Gs)` (`spm_csd_mtf.m:107`, `:129`, `:137`). `Gn` and `Gs` describe EEG electrode noise. No part of the machine produces them. So:

- The rig measures `S_neural = T diag(Gu) T^H` in region space (plus its own sensor noise, see D5).
- The rig plant returns `L S_neural L^T + Gn(f) * ones + diag(Gs(f, m))`, with `Gn`, `Gs` evaluated from `c.dynamics.spectra`. Reference, analytic machine and rig are then compared like with like, entry by entry.
- `RigExtras.addModelNoise = false` returns the neural part alone (used by E5, where common noise would create coherence by itself).

`machine.plant(c).csd` does the same (machine plan 1.3 item 5: it "adds `Gn` and `Gs` from `dynamics.spectra` digitally"). Acceptance test `RIG-like` checks it.

Rejected: synthesising `Gn`/`Gs` as random signals and adding them to the sampled channels. It adds estimator variance for terms that are known functions, and (D3) variance is what a fit cannot afford.

### D2. The rig has two drive modes; fits use the known-drive mode

- `"noise"`: all regions driven at once with independent random signals of spectrum `driveLevel * Gu`; cross-spectra estimated with Welch or MAR. This is the EEG-like measurement. It is what `rigPlant(c, rig)` does by default, what E1 judges, and what the viewer shows.
- `"multisine"`: one region at a time, a periodic sum of sines on exactly the requested frequencies with amplitudes that follow `Gu` and seeded random phases. After the transient, one period gives every column of the transfer exactly: `T_hat[:, r](f) = Y(f) / U_r(f)`. Then `S_neural = sum_r T_hat[:, r] Gu_r T_hat[:, r]^H`. The rig knows its own drive, as a real rig does.

Reason (**measured**, D3): a CSD estimated from a random drive has relative error about `2 / sqrt(K)` for K averages. A fit needs about 0.05% (the planted +0.338 moves the CSD by 0.13%). That is more than 10^7 averages per evaluation. The multisine mode reaches 5e-9 in 3 s of model time per region with an exact stepper (**measured**, D5).

`RigConfig` has no field for the drive mode. Contract change request CR1 adds one. Without it: `rigPlant(c, rig)` is the noise mode; scenarios and the viewer reach the multisine mode through `experiment.extras.rig(c, rig, { drive: "multisine" })`.

Rejected: (a) noise drive with the same drive record replayed at every evaluation. It makes finite differences clean but leaves a fixed error `T (S_uu_hat - Gu) T^H` of size `2 / sqrt(K)`; measured error of the recovered planted difference never fell below 0.09 up to K = 65536. (b) An input-referenced H1 estimator on a noise drive: same information as the multisine but with leakage and a matrix inverse per bin. (c) Simultaneous orthogonal multisines (Hadamard): halves the noise for the same time; more code; left as an upgrade.

### D3. Record length: stated honestly

**Measured** (Appendix A, rows S1 to S6):

| Quantity | Value |
|---|---|
| Welch, 2 s Hann segments, 50% overlap: error of the neural CSD against the analytic one | 0.377, 0.179, 0.091, 0.046 at K = 31, 127, 511, 2047 segments. Slope -0.501 in log-log |
| Welch bias floor (window smoothing), segments of 1, 2, 4, 8 s | 1.2%, 0.30%, 0.074%, 0.018% |
| Recovered planted difference, plant = leakage-free K-average estimate with a frozen drive | error sd 0.05 to 0.27; no improvement trend up to K = 65536 (that is 19 hours of model time per evaluation) |
| Same, independent drive records for the two fits | error sd 0.37 to 3.5 |
| MAR(8) at 125 Hz against the analytic CSD, infinite data | 22% (one model on the whole record). 30% with the pipeline's 2 s windows |
| Multisine, exact first-order-hold stepper, 1 kHz steps, 2 s settle + 1 s measured per region | 5.1e-9 |

Conclusions built into the plan: (1) E1 is judged on Welch in noise mode, where the square-root law holds. (2) Every fit with a measured rig in the loop uses the multisine mode. (3) MAR is implemented faithfully and its bias is reported as a number; it is never the estimator inside a fit against an analytic target.

### D4. Sensor noise: default 4e-5 model volts, fresh at every evaluation

- Region signals at default settings have RMS 0.40 model volts (**measured**, source space, before the lead field). The default `sensorNoise = 4e-5` is a dynamic range of 80 dB, which eddy-current and capacitive displacement sensors reach. It is a parameter, not a claim about a chosen sensor.
- Sensor noise is added to the **region** signals (the sensors sit on the masses), before the lead field.
- In multisine mode the measured CSD error from sensor noise is `5.8 * sensorNoise / sqrt(n)` for n measured periods at `driveLevel = 1` (**measured**: 5.8e-3 at 1e-3, one period). At the default, 4 periods: 1.2e-4.
- The drive waveform is replayed at every evaluation (a real rig plays the same file). Sensor noise is redrawn at every evaluation (seed derived from the evaluation counter). So finite differences are as noisy as on hardware.
- **Measured** with this noise model, Jacobian measured once with step 0.2, 4 periods: recovered planted difference -0.0085 +- 0.0018 at 4e-5; -0.010 +- 0.005 at 1e-4; the fit fails (-0.31) at 1e-3 (52 dB). So the sensor dynamic range is a design requirement: about 70 dB or better, or more averaging. The `rig-in-the-loop` scenario reports it.
- The noise is not subtracted from the measured CSD. Its floor `R * sensorNoise^2 / (n * fs * driveLevel)` on the diagonal (multisine) or `sensorNoise^2 / (fs * driveLevel)` (noise mode) is reported.

### D5. Time step, hold and sampling

- `MachineApi.simulate` is called with `dt = 1 / (fs * oversample)`, `oversample = max(1, ceil(1000 / fs))` (8 at 125 Hz: 1 ms of model time).
- The machine plan fixes the hold (its section 1.3 item 4): the drive samples are joined by straight lines (**first-order hold**), and `readout[r][k]` is the exact response at `t = k dt`, from rest. A sampled sinusoid then has the steady-state gain `H(f) * sinc^2(pi f dt)`. The rig divides the synthesised amplitude spectrum by that factor (`holdGain`), so the continuous-time drive has the intended spectrum.
- `RigExtras.hold` (`"foh"` default, `"zoh"`) selects the correction: `"zoh"` divides by `sinc(pi f dt)` and accounts for the half-step delay. It exists so the rig also works with a zero-order-hold machine and so the unit tests can show that the correction matters.
- Sampling: every `oversample`-th step, no anti-alias filter. The drive has no power above 55 Hz, so the response has none either.
- **Measured** with an exact first-order-hold stepper (the scheme of machine plan 4.8) on the lumped lag machine, multisine CSD error against the analytic CSD: 2.3e-11 at oversample 16, 5.1e-9 at 8, 9.6e-7 at 4, 1.5e-4 at 2, 1.7e-2 at 1. Without the correction 6.5e-4 at 16; with the wrong (zero-order) correction 3.3e-4 at 16. With an exact zero-order-hold stepper and its correction: 7.9e-9 at 16, 4.6e-7 at 8.
- The contract does not state the hold; only the machine plan does. CR2 asks to put it in the contract comment. Without it the plan still works: the hold is one option of the rig, and acceptance test `RIG-floor` measures the real agreement (limit 2e-3).

### D6. Common random numbers and determinism

Every random draw comes from `createRng(rig.seed)` through `fork` with fixed stream keys (section 4.1). Two rigs with the same seed, contraption and knobs return bit-identical CSDs for the same evaluation index. `RigExtras.replayDrive = false` and `freshSensorNoise = false` switch the two behaviours of D4.

### D7. The fit is a thin layer on foundation's `levenbergMarquardtAsync`

- Residual: the Hermitian CSD difference as a real vector of length `F * M^2` (section 4.5), divided by the noise standard deviation, followed by K prior rows `(theta_k - priorMean_k) / sqrt(priorVar_k)`. Its half squared norm is the negative log posterior up to a constant. Real and imaginary parts carry equal weight, as in `spm_nlsi_GN.m:422`, `:530` (`real(J'*iS*J)`, `real(J'*iS*e)`).
- Jacobian: forward differences through `Plant.csd` only, supplied to the optimiser through its `jacobian` callback so that evaluations are counted in one place and a measured Jacobian can be reused (`jacobianRefresh`, `startJacobian`).
- Bounds `KnobSpec.min/max`, largest step component 1.0.
- The start point defaults to the prior means and **never** to `plant.getKnobs()` (D10).
- Laplace covariance `inv(J^T J / sigma^2 + P0)`; log evidence by the Laplace formula (section 4.6).

Deviations from SPM's variational Laplace, on purpose: one isotropic noise level instead of the frequency-coupled precision of `spm_dcm_csd_Q.m`; no data rescaling (`spm_dcm_csd.m:159-161`); no hyperprior (`hE = 8`, `hC = 1/128`, `spm_dcm_csd.m:121-122`); `"estimate"` uses the evidence-framework update (section 4.6) instead of SPM's hyperparameter ascent. The fit is the same for the reference and the machine, which is what parity needs.

Rejected: an own optimiser (foundation's has async residuals, bounds, step cap and evaluation counts); foundation's built-in finite differences (cannot reuse a measured Jacobian, and the count of plant runs would be split over two places).

### D8. Scenario fits use a fixed noise level of 0.003

**Measured** on the exact machine, planted +0.338 recovered as: 0.297 (noise 0.01), 0.327 (0.005), 0.334 (0.003), 0.3376 (0.001). The prior (variance 1/16) pulls weakly identified gains towards zero when the assumed noise is large. The spike used 0.01, so its "0.31 +- 0.05" contains about -0.04 of prior pull. With 0.003 the pull is -0.004, and the fit is still regularised when the machine is slightly off. `"estimate"` is not used in judged scenarios: on a mismatched machine it rises to the mismatch level (2%) and the pull becomes -0.15 (**measured**). The default of `FitOptions.noise` is 0.003. E3 reports the result at 0.01, 0.003 and 0.001 side by side.

### D9. Calibration is needed for E3 under scatter; it is a reference-point calibration that needs no new API

**Measured**, 1% stiffness and damper scatter, 32 seeds, lumped machine, error of the recovered planted difference:

| Variant | sd | Largest of the first 8 seeds | Share of seeds inside +-0.12 |
|---|---|---|---|
| No calibration (fit noise 0.003) | 0.067 to 0.073 | 0.127 to 0.191 | 0.91 |
| Follower gains trimmed to nominal link strength only | 0.052 | 0.118 | 0.97 |
| Bench trim of every unit and link to 0.1% | 0.009 | 0.029 | 1.00 |
| **Reference-point calibration** | 0.007 to 0.013 | 0.015 | 1.00 |

Without calibration E3's second half ("within +-0.12 over 8 seeds") passes for a single seed with probability 0.9, so for all 8 with probability about 0.4. It needs a calibration.

**Reference-point calibration.** Measure the plant once at the default table (knobs at prior means). Compute the digital reference CSD at the same table. Keep the difference `Delta(f) = S_ref(theta0) - S_plant(theta0)` and add it to every later measurement. The machine is then used for how the spectrum *changes* with the knobs. Cost: one plant evaluation and one digital evaluation, once per machine. It sees no target and no truth. **Measured**: a 1.5% CSD error becomes 0.02%, 0.05%, 0.12%, 0.36% at knob distances (sd) 0.1, 0.25, 0.5, 1.0 from the calibration table; it also removes systematic errors (a 3% error from a 1 kHz follower bandwidth gave +0.18 on the planted difference without calibration and -0.004 with it).

How E3 is judged (owner-level, see section 7, Q1):
- E3 first half (no scatter): judged on the **uncalibrated** realistic machine, as the criterion is worded. The calibrated number is reported beside it.
- E3 second half (1% scatter, 8 seeds): judged on the **calibrated** machine. The uncalibrated numbers for the same seeds are reported beside it.

The owner's phrase "measure the machine with followers off, trim" is a bench trim. It cannot be expressed in the frozen API (intrinsic followers have no knob; there is no access to single units). CR4 asks for one optional function `MachineApi.calibrate`. If it exists at run time the `calibration` scenario adds a bench-trim row; if not, the row is left out with a note. Nothing else depends on it.

Rejected: (a) a multiplicative (Cholesky congruence) correction: **measured** equal to the additive one (sd 0.006 against 0.007) and more code. (b) A calibration from a measurement with the extrinsic followers off (knobs at -32) alone: it shows each region's own response but not the gain of any extrinsic link. Not measured as such; the partial trim that was measured (link gains only, sd 0.052) says that a partial calibration is not enough for +-0.12 over 8 seeds.

### D10. Keeping truth out of the fit

1. `fit(plant, target, opts)` receives a CSD (plain data) and a plant. Nothing else.
2. The start point is `opts.start` or the prior means. `plant.getKnobs()` is never read as a start. Acceptance test `FIT-blind` runs the same fit from two different initial plant states and requires bit-identical results and a first evaluation at the prior means.
3. Scenario code has three phases in three functions: **make targets** (the only code that sees truth: a separate reference plant instance, `setKnobs(truth)`, `csd`), **fit** (gets `Csd` objects and a plant built from the *default* table), **score** (compares results with truth). The fit phase function has no truth parameter.
4. The plant in the loop is always compiled from the default table (knobs 0), never from a truth table. Non-knob parameters are the same on both sides by construction (R7).
5. Scenarios always call `setKnobs` before `csd`. No code relies on a plant's initial knob values (the contract does not define them for a machine plant).
6. When a target is itself measured on a rig, its seed differs from the seed of the rig in the loop.

### D11. E5 needs a strong "on" state

**Measured**: with all 12 gains at prior values the largest magnitude-squared coherence between two regions (neural part, source space) is 0.015. It is already below E5's 0.05 with every follower on, because extrinsic coupling at prior gains is weak. So E5 as worded would pass trivially. The scenario therefore sets all extrinsic gains to +2 for the "on" state (largest coherence 0.52, still stable: largest real eigenvalue -17.5 1/s), requires it to be at least 0.2, and then turns the extrinsic followers off (knobs -32, SPM's own "absent", `spm_cmc_priors.m:80`) and requires at most 0.05. "All followers off" is read as "all extrinsic followers off": with the intrinsic followers off as well, the drive on ss never reaches the sp output and there is no signal to correlate.

### D12. What "1% stiffness scatter" means in `DesignParams.tolerance`

`{ diameterPct: 0.25, massPct: 0, damperPct: 1.0 }`. Stiffness goes with diameter to the 4th power, so 0.25% on diameter is 1% on stiffness. Damper scatter 1% and exact masses are what the spike's tolerance probe used (`probe2.py`), and E3's +-0.12 came from that probe.

### D13. Extras beside `ExperimentApi`

`experiment` is typed `Experiment extends ExperimentApi` and carries a member `extras` (the pattern Target uses). No contract change is needed. Tests and the viewer reach the estimators, the multisine rig, the surrogate rig, calibration, sensitivity and smoke runs through it.

### D14. Smoke mode

`experiment.run(id, { smoke: true })` runs a reduced size of a scenario (fewer seeds, shorter records). A smoke report is never judged: thresholds are dropped, `pass` is `null`, and the first note after the disclaimer says so. It exists so that the report-only scenarios that take minutes can be exercised in tests and in the viewer. Judged acceptance tests always run full size.

---

## 3. Module layout

```
src/experiment/
  index.ts                    exp-scenarios   the only public entry: `experiment`, types
  deps.ts                     exp-scenarios   the only file that imports ../target and ../machine
  cli.ts                      exp-scenarios   Node entry for `npm run lab`
  spectral/                   exp-spectral
    types.ts                  WelchOptions, MarOptions, MarModel, WelchInfo
    welch.ts                  welchCsd, welchInfo
    mar.ts                    marFit, marSpectrum, marCsd
    marProjection.ts          marProjection
    coherence.ts              coherence, maxOffDiagonalCoherence
    estimate.ts               estimateCsd
    index.ts                  re-exports the above
  report/                     exp-spectral
    builder.ts                ReportBuilder, DISCLAIMER, SeriesEx
    render.ts                 renderJson, renderMarkdown
    cliCore.ts                runCli, CliIo, CliApi
    index.ts
  rig/                        exp-rig
    types.ts                  RigExtras, Rig, RigDeps, RigDiagnostics, RigError
    streams.ts                STREAM keys
    drive.ts                  bandWeight, synthNoiseDrive, synthMultisine, holdGain
    measure.ts                runNoiseRecord, runMultisine, lineAmplitudes
    plant.ts                  createRig, defaultRig, defaultRigExtras
    surrogate.ts              sampledDrivePlant
    testing/fakeMachine.ts    a small exact state-space `simulate` for unit tests
    index.ts
  fit/                        exp-fit
    types.ts                  FitExtras, FitResultEx, Sensitivity, CalibratedPlant
    hvec.ts                   hvec, hvecLength
    fit.ts                    fit
    laplace.ts                laplace, updateNoise
    sensitivity.ts            sensitivity, posteriorSd
    calibration.ts            referencePointCalibration
    testing/toyPlant.ts       linear and mildly non-linear toy plants for unit tests
    index.ts
  scenarios/                  exp-scenarios
    constants.ts, lab.ts, registry.ts, one file per scenario (names in section 4.9)
```

Unit tests sit beside the code as `*.test.ts`. The three internal `index.ts` barrels re-export exactly the names listed.

### 3.1 `src/experiment/index.ts`

```ts
import type { ExperimentApi, Contraption, RigConfig, Plant, Csd, CTensor, FitOptions, Report, SpectralModel } from "../contracts";

export interface Experiment extends ExperimentApi {
  rigPlant(c: Contraption, rig: RigConfig): Rig;                       // noise drive unless rig.drive says otherwise (CR1)
  fit(plant: Plant, target: Csd, opts?: Partial<FitOptions> & Partial<FitExtras>): Promise<FitResultEx>;
  run(id: string, opts?: { seed?: number; onProgress?: (fraction: number, note: string) => void; smoke?: boolean }): Promise<Report>;
  readonly extras: ExperimentExtras;
}
export const experiment: Experiment;

export interface ExperimentExtras {
  readonly DISCLAIMER: string;
  readonly constants: {
    readonly plantedKnobId: "A2[3<-4]"; readonly plantedDelta: 0.338;
    readonly fitNoise: 0.003; readonly truthSd: 0.25;
    readonly scatter1pct: { readonly diameterPct: 0.25; readonly massPct: 0; readonly damperPct: 1 };
  };
  welchCsd(signals: readonly Float64Array[], fs: number, freqs: ArrayLike<number>, opts?: Partial<WelchOptions>): Csd;
  welchInfo(samples: number, fs: number, opts?: Partial<WelchOptions>): WelchInfo;
  marCsd(signals: readonly Float64Array[], fs: number, freqs: ArrayLike<number>, opts?: Partial<MarOptions>): Csd;
  marProjection(spectrum: (freqHz: number) => CTensor, fs: number, order: number, freqs: ArrayLike<number>, opts?: { grid?: number }): Csd;
  coherence(csd: Csd): Float64Array;                                   // [F, M, M] magnitude-squared coherence
  hvec(csd: Csd): Float64Array;                                        // section 4.5
  rig(c: Contraption, rig: RigConfig, extras?: Partial<RigExtras>): Rig;
  defaultRigExtras(rig: RigConfig): RigExtras;
  /** One noise-mode record: sampled region signals with sensor noise, and the drive at the same instants. */
  record(c: Contraption, rig: RigConfig, knobs?: ArrayLike<number>): { fs: number; signals: Float64Array[]; drive: Float64Array[] };
  surrogateRig(base: Plant, spectra: SpectralModel, opts: { averages: number; seed: number }): Plant;
  sensitivity(plant: Plant, freqs: ArrayLike<number>, opts?: { at?: ArrayLike<number>; step?: number; central?: boolean }): Promise<Sensitivity>;
  calibrate(plant: Plant, reference: Csd, opts?: { at?: ArrayLike<number> }): Promise<CalibratedPlant>;
}

export type { Rig, RigExtras, RigDiagnostics } from "./rig";
export type { FitExtras, FitResultEx, Sensitivity, CalibratedPlant } from "./fit";
export type { WelchOptions, MarOptions, WelchInfo } from "./spectral";
export type { SeriesEx } from "./report";
```

Nothing else is exported. `experiment.estimateCsd` is `spectral/estimate.ts`'s `estimateCsd`. `experiment.defaultRig` is `rig/plant.ts`'s `defaultRig`.

### 3.2 `spectral/` (exp-spectral)

```ts
// types.ts
export interface WelchOptions { segmentSeconds: number /* 2 */; overlap: number /* 0.5 */; window: "hann" | "rect" /* "hann" */; detrend: boolean /* true: remove each segment's mean */ }
export interface WelchInfo { segmentSamples: number; step: number; segments: number; effectiveAverages: number }
export interface MarOptions { order: number /* 8 */; mode: "pipeline" | "pooled" /* "pipeline" */; epochSeconds: number /* 4 */; windowSeconds: number /* 2 */; principalMode: boolean /* true */ }
/** x_t = sum_k B_k x_{t-k} + e_t.  B[k-1] is M*M row-major.  noiseCov is M*M row-major. */
export interface MarModel { order: number; channels: number; B: Float64Array[]; noiseCov: Float64Array; rows: number }

// welch.ts
export function welchCsd(signals: readonly Float64Array[], fs: number, freqs: ArrayLike<number>, opts?: Partial<WelchOptions>): Csd;
export function welchInfo(samples: number, fs: number, opts?: Partial<WelchOptions>): WelchInfo;

// mar.ts
export function marFit(segments: readonly (readonly Float64Array[])[], order: number): MarModel;   // one model from the pooled normal equations of all segments
export function marSpectrum(model: MarModel, fs: number, freqs: ArrayLike<number>): CTensor;         // [F, M, M], two-sided per Hz
export function marCsd(signals: readonly Float64Array[], fs: number, freqs: ArrayLike<number>, opts?: Partial<MarOptions>): Csd;

// marProjection.ts
export function marProjection(spectrum: (freqHz: number) => CTensor, fs: number, order: number, freqs: ArrayLike<number>, opts?: { grid?: number /* 4000 */ }): Csd;

// coherence.ts
export function coherence(csd: Csd): Float64Array;                       // [F*M*M] row-major, |S_ij|^2 / (S_ii S_jj); diagonal 1
export function maxOffDiagonalCoherence(csd: Csd): number;

// estimate.ts  (the contract function)
export function estimateCsd(signals: readonly Float64Array[], fs: number, freqs: ArrayLike<number>, opts: Pick<RigConfig, "estimator" | "marOrder">): Csd;
```

`estimateCsd` calls `welchCsd` with default options, or `marCsd` with `{ order: opts.marOrder }`.
Errors (all `Error` with a message starting `experiment.<function>: `): fewer than 2 samples; channels of unequal length; a frequency `<= 0` or `>= fs / 2`; `marFit` with fewer than `2 * (order * M + order)` rows.

### 3.3 `report/` (exp-spectral)

```ts
// builder.ts
export const DISCLAIMER: string;      // the standing note, verbatim from the top of this plan
export interface SeriesEx { id: string; label: string; x: number[]; y: number[]; xLabel?: string; yLabel?: string; yScale?: "linear" | "log" }
export class ReportBuilder {
  constructor(scenario: Scenario, opts?: { smoke?: boolean });
  metric(id: string, label: string, value: number, unit: string, threshold?: { op: "<=" | ">="; value: number }): this;
  series(s: SeriesEx): this;
  note(text: string): this;
  build(seconds: number): Report;
}

// render.ts
export interface LabMeta { command: string; seed: number; smoke: boolean }
export function renderJson(reports: readonly Report[], meta: LabMeta): string;
export function renderMarkdown(reports: readonly Report[], meta: LabMeta): string;

// cliCore.ts
export interface CliIo { mkdirp(dir: string): void; writeFile(path: string, text: string): void; log(line: string): void; error(line: string): void }
export interface CliApi { readonly scenarios: readonly Scenario[]; run(id: string, opts?: { seed?: number; smoke?: boolean; onProgress?: (fraction: number, note: string) => void }): Promise<Report> }
export function runCli(argv: readonly string[], api: CliApi, io: CliIo): Promise<number>;   // resolves to the exit code
```

Rules of `ReportBuilder`:
- `metric` throws on `NaN` or infinite `value` (a scenario that cannot compute a number leaves the metric out and adds a note). `pass = value <= threshold.value` or `>=`. Duplicate ids throw.
- `build`: `notes[0]` is `DISCLAIMER`. `pass` is `null` if no metric has a threshold, else the AND of all `pass` fields.
- With `smoke: true`: thresholds are not stored, `pass` is `null`, `notes[1]` is `"Smoke run at reduced size: not judged."`.
- `series` copies `x` and `y` into plain arrays; lengths must match.

`renderJson`: `JSON.stringify({ schema: 1, generator: "stick-machine-sim lab", command, seed, smoke, disclaimer: DISCLAIMER, reports }, null, 2)`.
`renderMarkdown`: `# Lab report`, the disclaimer as a block quote, a summary table (scenario id, title, `PASS` / `FAIL` / `report only`, seconds), then one `## <title>` section per report with a metric table (id, label, value with 4 significant digits, unit, threshold, pass) and the notes as a list. Series are listed by id and length only.

`runCli` grammar: `lab <scenario-id | all> [--seed N] [--out DIR] [--smoke]` and `lab --list`. Default `--seed 1`, `--out lab-reports`. For one scenario it writes `<out>/<id>.json` and `<out>/<id>.md`; for `all` it runs the registry in order, writes each pair, then `<out>/all.json` and `<out>/all.md`. It logs one line per progress change of at least 10% and one result line per scenario. Exit code: 0 if no report has `pass === false`; 1 if one has; 2 for a usage error or unknown id (the message lists the ids).

### 3.4 `rig/` (exp-rig)

```ts
// types.ts
export interface RigExtras {
  drive: "noise" | "multisine";        // "noise"
  oversample: number;                  // max(1, ceil(1000 / fs))
  hold: "foh" | "zoh";                 // "foh": what MachineApi.simulate does with the drive samples (machine plan 1.3 item 4)
  settleSeconds: number;               // 2      (noise mode; multisine uses settlePeriods)
  settlePeriods: number;               // 2
  band: readonly [number, number, number, number];   // [0.5, 1.5, min(47, 0.376 fs), min(55, 0.44 fs)]
  maxBlockSeconds: number;             // 512
  addModelNoise: boolean;              // true
  applyLeadfield: boolean;             // true; false: outputs are the regions
  replayDrive: boolean;                // true
  freshSensorNoise: boolean;           // true
}
export interface RigDiagnostics {
  evaluations: number; steps: number; simulatedSeconds: number;       // totals since creation
  last: { drive: "noise" | "multisine"; blocks: number; segments?: number; effectiveAverages?: number; periods?: number;
          periodSeconds?: number; rmsRegion: number[]; peakRegion: number[]; periodicityError?: number; sensorFloor: number } | null;
}
export interface Rig extends Plant {
  readonly config: RigConfig; readonly extras: RigExtras;
  readonly diagnostics: RigDiagnostics;
  /** Neural CSD in region space [F, R, R], model units, no lead field, no Gn/Gs. Runs a measurement. */
  regionCsd(freqs: ArrayLike<number>): Promise<Csd>;
  /** Multisine only: measured transfer [F, R, R], region signal per unit drive. Runs a measurement. */
  measuredTransfer(freqs: ArrayLike<number>): Promise<CTensor>;
  /** Noise mode: one record at the current knobs. Runs a measurement. */
  record(): { fs: number; signals: Float64Array[]; drive: Float64Array[] };
}
export interface RigDeps {
  simulate: MachineApi["simulate"];
  estimate: ExperimentApi["estimateCsd"];
}
export class RigError extends Error { readonly code: "diverged" | "bad-frequency" | "bad-config"; }   // name = "RigError"

// plant.ts
export function defaultRig(): RigConfig;   // { fs: 125, duration: 120, sensorNoise: 4e-5, driveLevel: 1, estimator: "welch", marOrder: 8, seed: 1 }
export function defaultRigExtras(rig: RigConfig): RigExtras;
export function createRig(c: Contraption, rig: RigConfig, deps: RigDeps, extras?: Partial<RigExtras>): Rig;

// drive.ts
export function bandWeight(freqHz: number, band: readonly [number, number, number, number]): number;   // 0..1
/** Gain of the hold on a sampled sinusoid. x = pi f dt. "foh": (sin x / x)^2. "zoh": sin x / x. 1 at f = 0. */
export function holdGain(freqHz: number, dt: number, hold: "foh" | "zoh"): number;
export function synthNoiseDrive(spectrum: (freqHz: number) => number, steps: number, dt: number, rng: Rng): Float64Array;
export function synthMultisine(lines: readonly { freqHz: number; amplitude: number; phase: number }[], steps: number, dt: number): Float64Array;

// measure.ts
export function lineAmplitudes(signal: Float64Array, fs: number, freqs: ArrayLike<number>, t0: number): { re: Float64Array; im: Float64Array };

// surrogate.ts
/** K-average, leakage-free estimate with a frozen drive record: S = T G^(1/2) W G^(1/2) T^H + Gn + diag(Gs). `base.transfer` must exist. */
export function sampledDrivePlant(base: Plant, spectra: SpectralModel, opts: { averages: number; seed: number }): Plant;
```

`createRig` reads from the contraption only `c.knobs`, `c.dynamics.regions`, `c.dynamics.leadfield`, `c.dynamics.spectra`. The rig's knobs start at the prior means (as `machine.plant(c)` does, machine plan 1.3 item 1). `rig.drive` (CR1), if present on the config object, sets the default of `extras.drive`.

Plant members of a `Rig`: `name = "rig(" + drive + ")"`; `knobs = c.knobs`; `outputs = leadfield.length` (or the number of regions when `applyLeadfield` is false); `getKnobs` returns a copy; `setKnobs` checks length and finiteness and does **not** clamp; `transfer` is absent; `csd(freqs)` runs a measurement (section 4.2, 4.3) and resolves with the result. The last result is cached by the bytes of (knobs, freqs): a second call with the same arguments returns the cached CSD without a new measurement.

### 3.5 `fit/` (exp-fit)

```ts
// types.ts
export interface FitExtras {
  jacobianRefresh: number;            // 1: new finite-difference Jacobian after every accepted step. n: after every n-th. Infinity: only the first
  startJacobian?: Float64Array;       // raw Jacobian [n * K] at the start point, from an earlier FitResultEx.startJacobian
  tolCost: number;                    // 1e-10  relative decrease of the objective that ends the fit
  maxStep: number;                    // 1.0
  noiseFloor: number;                 // 1e-6   lower bound for "estimate"
}
export interface FitResultEx extends FitResult {
  readonly noiseLevel: number;        // the relative noise level used at the end
  readonly termination: "gradient" | "step" | "cost" | "maxIterations" | "stalled";
  readonly failedEvaluations: number; // plant evaluations that threw or returned non-finite values
  readonly atBound: readonly number[];// knob indices within 1e-9 of min or max
  readonly startJacobian: Float64Array;   // raw [n * K], d hvec(csd) / d knob at the start point
  readonly jacobian: Float64Array;        // raw [n * K] used for the covariance
}
export interface Sensitivity {
  readonly n: number; readonly K: number;
  readonly jacobian: Float64Array;            // [n * K] row-major, d hvec(csd) / d knob, divided by |hvec(csd(at))|
  readonly singularValues: Float64Array;      // [K], descending
  readonly rightVectors: Float64Array;        // [K * K], row i is the knob direction of singular value i
  readonly conditionNumber: number;
  readonly evaluations: number;
}
export interface CalibratedPlant extends Plant {
  readonly inner: Plant;
  readonly correction: Csd;             // Delta, added to every measurement
  readonly correctionNorm: number;      // |Delta|_F / |reference|_F
  readonly at: Float64Array;
}

// hvec.ts
export function hvec(data: CTensor): Float64Array;          // data is [F, M, M]
export function hvecLength(F: number, M: number): number;   // F * M * M

// fit.ts
export function fit(plant: Plant, target: Csd, opts?: Partial<FitOptions> & Partial<FitExtras>): Promise<FitResultEx>;

// laplace.ts
export function laplace(jRaw: Float64Array, n: number, K: number, rawResidual: Float64Array, sigma: number, knobs: ArrayLike<number>, priorMean: ArrayLike<number>, priorVar: ArrayLike<number>): { covariance: Float64Array; logEvidence: number; gamma: number };
export function updateNoise(rawResidualNorm2: number, n: number, gamma: number, targetNorm: number, floor: number): number;   // new relative noise level

// sensitivity.ts
export function sensitivity(plant: Plant, freqs: ArrayLike<number>, opts?: { at?: ArrayLike<number>; step?: number /* 1e-4 */; central?: boolean /* true */ }): Promise<Sensitivity>;
export function posteriorSd(s: Sensitivity, noiseLevel: number, priorVar: ArrayLike<number>): Float64Array;   // [K]

// calibration.ts
export function referencePointCalibration(plant: Plant, reference: Csd, opts?: { at?: ArrayLike<number> }): Promise<CalibratedPlant>;
```

Defaults of `FitOptions` inside `fit`: `maxIterations 40`, `fdStep 1e-3`, `start` prior means, `noise 0.003`.

### 3.6 `scenarios/` (exp-scenarios)

```ts
// constants.ts
export const FREQS: readonly number[];                 // PAPER_FREQS_HZ
export const PLANTED_KNOB_ID = "A2[3<-4]"; export const PLANTED_DELTA = 0.338;
export const FIT_NOISE = 0.003; export const TRUTH_SD = 0.25;
export const FIT_ANALYTIC = { noise: 0.003, fdStep: 1e-3, maxIterations: 40 } as const;
export const FIT_RIG = { noise: 0.003, fdStep: 0.2, maxIterations: 12, jacobianRefresh: Infinity, tolCost: 1e-4 } as const;
export const SCATTER_1PCT = { diameterPct: 0.25, massPct: 0, damperPct: 1 } as const;

// registry.ts
export interface ScenarioContext { seed: number; smoke: boolean; progress(fraction: number, note: string): void; report: ReportBuilder }
export interface ScenarioDef extends Scenario { run(ctx: ScenarioContext): Promise<void> }
export const SCENARIOS: readonly ScenarioDef[];        // order of section 4.9
export function runScenario(id: string, opts?: { seed?: number; smoke?: boolean; onProgress?: (fraction: number, note: string) => void }): Promise<Report>;

// lab.ts  (helpers shared by scenarios; signatures in section 4.8)
```

`experiment.scenarios` is `SCENARIOS.map(({ id, title, description, cost }) => ({ id, title, description, cost }))`, frozen: plain data without functions, so it can be posted to and from a Web Worker.

`runScenario`: unknown id rejects with `Error("experiment.run: unknown scenario '<id>'. Known: ...")`; `seed` defaults to 1 (must be an integer >= 0); times the run with `performance.now()`; calls `onProgress(0, "start")` and `onProgress(1, "done")`.

---

## 4. Algorithms and formulas

Notation: `F` frequencies, `R` regions, `M` output modes, `K` knobs, `fs` sampling rate, `dt` simulation step, `n = F M^2`.

### 4.1 Random streams

`root = createRng(rig.seed)`. Stream keys (constants in `rig/streams.ts`): `DRIVE = 1`, `SENSOR = 2`, `PHASE = 3`, `SURROGATE = 4`. Scenario code uses `createRng(seed).fork(TRUTH = 11)` for truth tables and passes `seed + i` to rigs and to `DesignParams.tolerance.seed`.

- Noise drive of block `b`, region `r`: `root.fork(DRIVE).fork(b).fork(r)`; if `replayDrive` is false, `root.fork(DRIVE).fork(1000 + e)` replaces `root.fork(DRIVE)`, with `e` the evaluation index (0 for the first `csd` call that is not served from the cache).
- Sensor noise of evaluation `e`, block or drive-region `b`, sensed region `r`: `root.fork(SENSOR).fork(freshSensorNoise ? e : 0).fork(b).fork(r)`.
- Multisine phases of drive region `r`: `root.fork(PHASE).fork(r)`, one `uniform() * 2 pi` per line in ascending frequency.

### 4.2 Noise mode

Inputs: `rig`, `extras`, current knobs, `freqs`.

1. Checks. Every requested frequency must lie in `[band[1] + 2 / Tseg, band[2] - 2 / Tseg]` with `Tseg = 2` s (the Hann main lobe is `+-2 / Tseg` wide): `[2.5, 46]` Hz at defaults. Otherwise `RigError("bad-frequency")`. `fs >= 2.3 * max(freqs)` or `RigError("bad-config")`.
2. Blocks. `N = floor(duration * fs)` output samples; `B = ceil(duration / maxBlockSeconds)`; each block has `Nb = floor(N / B)` samples (a remainder below `B` samples is dropped). Steps per block: `(settleSteps + Nb * oversample)` with `settleSteps = round(settleSeconds * fs) * oversample`.
3. Drive of region `r` in a block: `synthNoiseDrive(f => driveLevel * Gu(f, r) * bandWeight(f) / holdGain(f, dt, hold)^2, steps, dt, rng)`.
   - `bandWeight`: 0 for `f <= b0`; `0.5 - 0.5 cos(pi (f - b0) / (b1 - b0))` on `(b0, b1)`; 1 on `[b1, b2]`; `0.5 + 0.5 cos(pi (f - b2) / (b3 - b2))` on `(b2, b3)`; 0 for `f >= b3`.
   - `synthNoiseDrive`: `Nf = nextPow2(steps)`; for `k = 1 .. Nf/2 - 1` with `S_k = spectrum(k / (Nf dt)) > 0`, in ascending `k`: `X[k] = sqrt(S_k * Nf / (2 dt)) * (g1 + i g2)` with `g1 = rng.normal()`, then `g2 = rng.normal()`; all other bins zero; `x = irfft(X, Nf)`; return the first `steps` values. (`E|X[k]|^2 = S_k Nf / dt`, so the periodogram `|X|^2 dt / Nf` equals `S_k`: two-sided density per Hz. A slice of a periodic stationary Gaussian sequence is stationary with the same spectrum.) Do not evaluate `spectrum` where `bandWeight` is 0.
4. `traj = deps.simulate(c, { dt, steps, drive, knobs, recordNodes: false })`. If any readout value is non-finite or exceeds 1e6 in magnitude: `RigError("diverged")`.
5. Sample: `y_r[j] = traj.readout[r][settleSteps + j * oversample]`, `j = 0 .. Nb - 1`. Add sensor noise `rig.sensorNoise * normal()` per sample (stream of 4.1).
6. Lead field (unless `applyLeadfield` is false): `z_m[j] = sum_r L[m][r] y_r[j]`.
7. Estimate per block: `deps.estimate(z, fs, freqs, { estimator: rig.estimator, marOrder: rig.marOrder })`; average the blocks' CSDs with equal weights; divide by `driveLevel`.
8. Unless `addModelNoise` is false: add `Gn(f)` to every entry and `Gs(f, m)` to the diagonal (`c.dynamics.spectra.noiseCommon`, `noiseSpecific`). With `applyLeadfield` false there are no modes and `addModelNoise` must be false (`RigError("bad-config")` otherwise).
9. Diagnostics: RMS and peak of each region signal, segments and effective averages (from the block length; formula in 4.4), `sensorFloor = sensorNoise^2 / (fs * driveLevel)`.

The synthesised drives of all blocks are kept in memory when `replayDrive` is true (at defaults: 4 regions x 122 000 steps x 8 bytes = 4 MB).

`regionCsd(freqs)` is steps 1 to 7 with `applyLeadfield = false` and no step 8. `record()` returns the sampled `y_r` of block 0 (with sensor noise) and the drive of block 0 at the same instants (`drive[r][settleSteps + j * oversample]`).

### 4.3 Multisine mode

1. Period: `P` is the smallest of 1, 2, 4, 8 s such that every `freqs[i] * P` is an integer within 1e-9 and `fs * P` is an integer; none fits: `RigError("bad-frequency")`. Every frequency must be below `0.45 fs`. `df = 1 / P`.
2. Periods measured per region: `n = max(1, floor(duration / (R * P)) - settlePeriods)`. (Scenarios set `duration = R * P * (settlePeriods + n)`.)
3. For each drive region `r`:
   - lines: `amplitude_k = sqrt(4 * driveLevel * Gu(f_k, r) * df) / holdGain(f_k, dt, hold)`, `phase_k` from 4.1. (A cosine of amplitude `a` carries `a^2 / 4` per side; over a bin of width `df` the two-sided density is `a^2 / (4 df)`.)
   - `u[j] = sum_k amplitude_k cos(2 pi f_k j dt + phase_k)` for `j = 0 .. steps - 1`, `steps = (settlePeriods + n) * P / dt`; all other regions' drives are zero arrays.
   - simulate, check divergence as in 4.2, sample every `oversample`-th step from `t0 = settlePeriods * P`, add sensor noise.
   - `lineAmplitudes(y, fs, freqs, t0)`: `Y(f_k) = (2 / Ns) sum_j y[j] exp(-i 2 pi f_k (t0 + j / fs))`, `Ns = n P fs`. This is the complex amplitude `A` of `Re(A exp(i 2 pi f t))`.
   - column `r` of the transfer: `T_hat[f_k][q][r] = Y_q(f_k) / (a_k exp(i (phase_k - delta_k)))`, with `a_k = sqrt(4 * driveLevel * Gu * df)` (the amplitude after the hold) and `delta_k = 0` for `"foh"`, `pi f_k dt` for `"zoh"` (a zero-order hold delays by half a step).
   - if `n >= 2`: `periodicityError = max over regions of |y(first period) - y(second period)|_2 / |y(first period)|_2`, computed before sensor noise is added.
4. `S_region(f_k) = sum_r T_hat[:, r] Gu(f_k, r) T_hat[:, r]^H`. Then lead field `L S_region L^T` and step 8 of 4.2.
5. `sensorFloor = R * sensorNoise^2 / (n * fs * driveLevel)`.

Cost per evaluation: `R * (settlePeriods + n) * P` model seconds. At defaults with `n = 1`: 12 s, 12 000 steps.

`rig.estimator` and `rig.marOrder` are ignored in this mode.

### 4.4 Welch estimator

`L = min(N, round(segmentSeconds * fs))`, `step = max(1, round(L * (1 - overlap)))`, `segments = floor((N - L) / step) + 1`. Window `w = getWindow(kind, L)` (periodic), `U = sum w^2`.

For each segment `s` and channel `i`: remove the segment mean (if `detrend`), then `X_i(f) = sum_j w[j] x[j] exp(-i 2 pi f j / fs)` evaluated **directly at each requested frequency** (precompute `w[j] cos`, `w[j] sin` tables of size `F x L`). No FFT and no interpolation: the segment length need not be a power of two and any frequency below `fs / 2` is allowed.

`S[f][i][j] = (1 / (segments * fs * U)) * sum_s X_i(f) conj(X_j(f))`.

Check of the scale: white noise of variance `s^2` gives `E|X|^2 = s^2 U`, so `S = s^2 / fs` (units.ts rule 6; foundation plan 4.10 states the same formula).

`welchInfo.effectiveAverages = segments / (1 + 2 * sum_{m=1}^{segments-1} (1 - m / segments) * rho_m)`, `rho_m = (sum_j w[j] w[j + m * step] / U)^2` (zero once `m * step >= L`). For Hann at 50% overlap `rho_1 = 1/36`, so the result is about `0.947 * segments` (Welch 1967; Harris 1978, eq. 21).

Predicted error of an estimate with `K` effective averages: `sqrt( sum_f (trace S(f))^2 / K ) / |S_total|_F`, because `Cov(S_hat_ij, S_hat_kl) = S_ik conj(S_jl) / K` for a complex Gaussian process. E1 reports measured over predicted.

Cost: `segments * L * F * M * 2` multiply-adds. 1024 s at 125 Hz, 4 channels, 42 bins: 86 million.

### 4.5 Hermitian CSD as a real vector (`hvec`)

For each frequency in order: the `M` real diagonal entries `Re S_ii` (i ascending); then for each pair `i < j` (i ascending, then j ascending): `sqrt(2) Re S_ij`, `sqrt(2) Im S_ij`. Length `F M^2`. Only the upper triangle is read. For a Hermitian `S` the squared 2-norm equals the squared Frobenius norm over all entries, so `|hvec(a) - hvec(b)| / |hvec(b)|` is the project's error metric.

### 4.6 Fit

```
freqs = target.freqs;  y = hvec(target.data);  n = y.length;  ny = |y|_2     (throw if ny == 0 or target is not [F, M, M] with M == plant.outputs)
mu_k, v_k, lo_k, hi_k = priorMean, priorVar, min, max of plant.knobs[k];  P0 = diag(1 / v_k)
theta0 = opts.start ?? mu        (clipped into [lo, hi]; plant.getKnobs() is never read)

raw(theta):                      memoised on the bytes of theta (keep the last 4K + 8 entries)
    plant.setKnobs(theta);  G = await plant.csd(freqs);  evaluations += 1
    return hvec(G.data) - y
    if the plant throws or the result has a non-finite value: failedEvaluations += 1; return a vector of NaN
    (at theta0 this is fatal: throw Error("experiment.fit: the plant failed at the start point: ..."))

jRaw(theta):                     n x K, forward differences
    for each k:  h = fdStep, or -fdStep if theta_k + fdStep > hi_k
                 column k = (raw(theta + h e_k) - raw(theta)) / h
    reuse rule: keep a counter `a` of accepted steps since the last fresh Jacobian. A fresh one is computed
    at the first request (unless opts.startJacobian is given) and whenever a >= jacobianRefresh; otherwise
    the stored one is returned unchanged.

sigma = s_rel * ny / sqrt(n),   s_rel = opts.noise (number), or the current estimate
residual(theta) = [ raw(theta) / sigma ;  (theta - mu) / sqrt(v) ]            length n + K
jacobian(theta) = [ jRaw(theta) / sigma ;  diag(1 / sqrt(v)) ]                (n + K) x K, row-major

result = await levenbergMarquardtAsync(residual, theta0, {
    jacobian, lower: lo, upper: hi, maxStep, lambda0: 1e-2, maxIterations, tolCost, tolX: 1e-12, tolGrad: 1e-10,
    onIteration: it => if it.accepted: push { iteration: trace.length, knobs: copy of it.x, cost: it.cost } to trace and call opts.onIteration })
```

The objective `0.5 |residual|^2 = |raw|^2 / (2 sigma^2) + 0.5 (theta - mu)^T P0 (theta - mu)` is the `cost` in the trace. `trace[0]` is the start point (iteration 0), pushed before the optimiser runs.

**`noise: "estimate"`.** Rounds: start with `s_rel = 0.1`; run the optimiser for at most 3 iterations from the current point (the memo and the stored Jacobian make the restart free of plant runs); then
`gamma = K - trace(C P0)` with `C = inv(jRaw^T jRaw / sigma^2 + P0)`, and `s_rel <- max(noiseFloor, sqrt(|raw|^2 / max(n - gamma, 1)) * sqrt(n) / ny)` (the evidence-framework update: MacKay, Neural Computation 4, 1992, eq. 2.21 to 2.22, written for one noise level). Stop when `|ln(new / old)| < 0.02` and the optimiser reported convergence, or after 12 rounds, or when `maxIterations` total iterations are used.

**After the optimiser** (`theta*`, `r* = raw(theta*)`, `J* =` the Jacobian the optimiser last used, recomputed fresh at `theta*` only if the last accepted step had a component above 0.01 and `jacobianRefresh` is 1):
```
H = J*^T J* / sigma^2 + P0                         K x K
covariance = inv(H)                                 row-major K*K
logEvidence = -(n / 2) ln(2 pi sigma^2) - |r*|^2 / (2 sigma^2)
              - 0.5 sum_k (theta*_k - mu_k)^2 / v_k - 0.5 sum_k ln v_k - 0.5 ln det H
residual (FitResult) = |r*|_2 / ny
iterations = optimiser trial steps, summed over rounds;  evaluations = plant runs made by this call
converged  = optimiser's `converged` of the last round;  termination = its `reason`
plant.setKnobs(theta*)                              (the contract: "leaves the plant at the solution")
```
The log-evidence formula is the Laplace approximation with the prior's normalisation: `ln p(y) ~ ln p(y | theta*) + ln p(theta*) + (K/2) ln 2 pi - 0.5 ln det H`; the `K ln 2 pi` terms cancel. For a plant that is linear in the knobs it is exact (acceptance test `FIT-linear`). With `"estimate"` it is evaluated at the final noise level without a hyperprior term.

Evaluations per fit, **measured** on the lumped machine: 53 (4 iterations) for an exact-family target with truth sd 0.25; 21 when the truth is the start point; 34 with `jacobianRefresh: Infinity`; several hundred for the negative controls that hit bounds.

### 4.7 Sensitivity, calibration, surrogate

**Sensitivity.** `at` defaults to the prior means. `y0 = hvec(csd(at))`. Central differences with `step` (2K evaluations) or forward (K + 1). `jacobian = dy / (|y0|)`. `{u, s, v} = svd(jacobian as RMatrix n x K)`; `singularValues = s`; `rightVectors` row `i` = column `i` of `v`; `conditionNumber = s[0] / s[K-1]` (`Infinity` if `s[K-1] == 0`). The plant's knobs are restored to their previous values at the end.
`posteriorSd(s, noiseLevel, priorVar)`: `sqrt(diag(inv(J^T J * n / noiseLevel^2 + P0)))` with the normalised `J`.
**Measured** on the lumped lag model at `L = 10 I`: singular values 0.060, 0.059, 0.059, 0.0057, 0.0050, 0.0049, 0.0048, 0.0047, 0.0040, 0.0030, 0.0030, 0.0030; condition number 20.

**Reference-point calibration.** `prev = plant.getKnobs()`; `at = opts.at ?? prior means`; `plant.setKnobs(at)`; `m0 = await plant.csd(reference.freqs)`; `Delta = reference.data - m0.data`; `plant.setKnobs(prev)`. The returned plant shares `inner`'s knobs (`getKnobs`, `setKnobs` pass through), has `name = inner.name + "+refcal"`, no `transfer`, and `csd(freqs)` = `inner.csd(freqs) + Delta`. `freqs` must equal `reference.freqs` (same length, each within 1e-9) or it throws. The reference CSD is `target.referencePlant(defaultTable).csd(freqs)` at the prior means; the caller supplies it.

**Surrogate rig.** For each requested frequency `f` (index `i` in the call) draw `Z` as `averages x R` complex standard normals from `createRng(seed).fork(SURROGATE).fork(i)` (row by row, real then imaginary part, each `normal() / sqrt(2)`), `W = Z^H Z / averages`. `T = base.transfer(freqs)` (`[F, M, R]`, lead field included). `A = T diag(sqrt(Gu))`. `S = A W A^H + Gn + diag(Gs)`. The draw depends on the seed and on the position of the frequency in the call, not on the knobs, so the same `W` is used at every evaluation (frozen drive). Throws if `base.transfer` is absent.

### 4.8 MAR estimator

Sources: `spm_dcm_csd_data.m:183-221` (windows, order 8, averaging, principal mode), `spm_mar.m:6`, `:86`, `:93`, `:200` (model and sign), `spm_mar_spectra.m:80-84`, `:127` (spectrum and scale).

`marFit(segments, p)`: model `x_t = sum_{k=1}^{p} B_k x_{t-k} + e_t`. For each segment (channels `M`, length `T`) and `t = p .. T-1`: regressor row `[x_{t-1}^T, ..., x_{t-p}^T]` (length `M p`), response row `x_t^T`. Accumulate `XtX` and `XtY` over all segments; add the ridge `1e-10 * trace(XtX) / (M p)` to the diagonal; solve `XtX W = XtY` (`cholesky` + `choleskySolve`; fall back to `lstsq`). `B_k = (rows (k-1) M .. k M - 1 of W)^T`. Residual covariance `noiseCov = (YtY - W^T XtY) / (rows - M p)` with `rows` the total number of response rows. Each segment's channel means are removed first.
- SPM's `a_k` equals `-B_k` (`spm_mar.m:6`, `:200`).
- SPM divides the residual sum by the full length `N` (`spm_mar.m:93`); we divide by the residual degrees of freedom so that white noise comes out as `s^2 / fs` (units.ts rule 6). At 250 samples, 4 channels, order 8 the difference is 16%.
- Short-window bias: a spectrum computed from a fitted model is biased upwards by about `p M / w` for a window of `w` samples, because the coefficient errors enter through an inverse. **Measured** on white noise, 2 channels, order 8, 250-sample windows: the pipeline mode gives 1.064 times `s^2 / fs`; one model on 50 000 samples gives 1.002. Averaging over epochs does not remove it. This is a property of the pipeline's method and is kept.
- SPM returns the posterior mean of a Bayesian MAR with a learned global shrinkage prior (`spm_mar.m:107-166`); we return its starting point, the least-squares solution (`spm_mar.m:86`). The difference is small for well-conditioned data and is not verified against SPM (risk R6).

`marSpectrum`: `A(f) = I - sum_k B_k exp(-i 2 pi f k / fs)` (`spm_mar_spectra.m:80` with `a_k = -B_k`); `H = A^-1` (`cinv`); `S(f) = H noiseCov H^H / fs`. SPM multiplies by `2 / ns` (`spm_mar_spectra.m:127`, a one-sided convention); units.ts rule 6 fixes the two-sided `1 / fs`.

`marCsd`, mode `"pipeline"` (default): `Ne = round(epochSeconds * fs)` (or `N` if the record is shorter); epochs `e = 0 .. floor(N / Ne) - 1`; `w = min(floor(windowSeconds * fs), Ne)` (`spm_dcm_csd_data.m:183`); `Nw = max(8 * (floor(Ne / w) - 1), 1)` (`:200`); window `k = 0 .. Nw - 1` starts at `floor(k * w / 8)` inside each epoch (`:205`). For each `k`: `P_k = mean over epochs of marSpectrum(marFit([that window], order))` (`:207-214`). Then, if `principalMode` and `Nw > 1`: stack `vec(P_k)` as the columns of a complex matrix `Kmat` (`F M^2 x Nw`); `v1` = the eigenvector of the largest eigenvalue of the Hermitian `Kmat^H Kmat` (power iteration, 200 steps, start vector all ones); result `P = (Kmat v1) * conj(mean(v1))` (`:219-220`). Otherwise the mean of the `P_k`.
- SPM writes `u s mean(v)` without the conjugate. The two agree when `v1` is real, which it is up to a phase for stationary data; the conjugate form does not depend on that phase.
- Mode `"pooled"`: one `marFit` over all whole epochs, one spectrum. It converges to the population projection below; the pipeline mode does not (short-window averaging).

`marProjection` (what an order-p MAR gives with infinite data): grid `f_g = (g + 0.5) * fs / (2 * grid)`, `g = 0 .. grid - 1`; autocovariances `R(k) = 2 * (fs / (2 grid)) * sum_g Re[ S(f_g) exp(i 2 pi f_g k / fs) ]` for `k = 0 .. p` (`R(k) = E[x_t x_{t-k}^T]`, real); block Yule-Walker: `G[(a-1)M.., (b-1)M..] = R(b - a)` for `b >= a`, `R(a - b)^T` otherwise (`a, b = 1 .. p`); `g[(a-1)M..] = R(a)^T`; `W = solve(G, g)`; `noiseCov = R(0) - g^T W`; `B_k` from `W` as in `marFit`; return `marSpectrum`. **Measured**: a pooled fit approaches it (5.7%, 1.8%, 0.85% at 256, 2048, 8192 s) while both stay 22% from the analytic CSD.

### 4.9 Scenarios

Common set-up (`scenarios/lab.ts`):

```ts
export function stdTable(delayModel?: DelayModel): DcmTable;                    // target.defaultTable({ regions: 4, preset: "H1", delayModel: delayModel ?? "lag" })
export function refPlant(table: DcmTable): Plant;                              // target.referencePlant(table)
export function compileMachine(table: DcmTable, overrides?: Partial<DesignParams>): Contraption;   // machine.compile(target.requiredDynamics(table), { ...machine.defaultParams(), ...overrides })
export function machinePlant(c: Contraption): Plant;                           // machine.plant(c)
export function knobIndex(plant: Plant, id: string): number;                   // throws if absent
export function priorMeans(plant: Plant): Float64Array;
export function truthVector(seed: number, plant: Plant, sd?: number): Float64Array;   // priorMean + sd * normal, stream TRUTH, clipped to [min + 0.05, max - 0.05]
export function targetCsd(table: DcmTable, knobs: ArrayLike<number>): Promise<Csd>;   // a NEW reference plant, setKnobs, csd(FREQS). The only place truth enters.
export function plantedTargets(table: DcmTable, base: ArrayLike<number>): Promise<{ base: Csd; planted: Csd }>;   // base and base + 0.338 on A2[3<-4], data model = table.delayModel
export function fitPair(plant: Plant, targets: { base: Csd; planted: Csd }, opts: Partial<FitOptions> & Partial<FitExtras>): Promise<{ difference: number; base: FitResultEx; planted: FitResultEx; evaluations: number }>;
export function transferError(a: Plant, b: Plant): number;                     // relativeError(a.transfer(FREQS), b.transfer(FREQS)); throws if either has no transfer
export function csdError(a: Plant, b: Plant): Promise<number>;
```

`plantedTargets` throws if `base[planted] + 0.338` exceeds the knob's `max` (with base sd 0.25 and max 2 this is a 6-sigma event; it is an error, not a silent clip).

`fitPair` fits `targets.base`, then `targets.planted`, passing the first result's `startJacobian` to the second fit (both start at the prior means, so it is the same matrix); `difference = planted.knobs[i] - base.knobs[i]` with `i = knobIndex(plant, PLANTED_KNOB_ID)`. It has no truth argument.

"Idealised machine" = `compileMachine(table, { idealised: true })`. "Realistic machine" = `compileMachine(table)` (the default design, criterion M3). "Scattered machine, level p, seed s" = `compileMachine(table, { tolerance: { diameterPct: p / 4, massPct: 0, damperPct: p, seed: s } })`. All tables are `stdTable("lag")` unless stated. `seed` is the run's seed (default 1).

Cost estimates use the machine plan's own estimates (its 4.9: a knob change plus CSD under 2 ms, `compile` 20 to 60 ms, one time step of 80 states 6400 multiply-adds, taken as 10 µs) and 10 ms for a reference CSD. They are estimates on estimates. The second figure in each scenario ("worst case") assumes 0.1 s per analytic CSD and 40 µs per step. Each scenario's report notes its real evaluation count.

Metric ids are fixed; tests and the viewer read them. "J" = judged, with the threshold; "R" = report only. Every series carries `xLabel`, `yLabel`, `yScale`.

#### 1. `forward-match` — Forward match: reference, idealised machine, realistic machine (cost: seconds; judged)

Builds reference plants and machines for `lag` and `none`; knob settings: prior means, and two `truthVector(seed + i)`.
| Metric | Kind | Definition |
|---|---|---|
| `fm.idealised.transfer-error.lag`, `.none` | J `<= 1e-6` | largest `transferError(idealised, reference)` over the three knob settings (M2's threshold) |
| `fm.realistic.transfer-error.lag` | J `<= 0.01` | same for the realistic machine at prior means (M3's threshold) |
| `fm.realistic.failed-checks` | J `<= 0` | number of `c.checks` with `ok === false` |
| `fm.realistic.csd-error.lag`, `fm.idealised.csd-error.lag` | R | `csdError` at prior means |
| `fm.signal-share` | R | `1 - target.extras.noiseShare(table)` |
Series: `|S_44(f)|` (the last mode's auto-spectrum) for reference, idealised, realistic (`fm.spectrum.reference`, `.idealised`, `.realistic`, log y); relative transfer error per frequency for the realistic machine (`fm.error-by-frequency`).

#### 2. `spm-gap` — Standing gap to SPM's delay operator (instant; report only)

`g = target.extras.delayGaps(stdTable())`. Metrics (R): `gap.lag-vs-spm`, `gap.none-vs-spm`, `gap.pure-vs-spm`, `gap.lag-vs-pure`, `gap.spm-first-order-vs-spm`, `gap.all-delayed-vs-spm`, and `gap.csd.lag-vs-spm` (`csdError` of the two reference plants). Series: per-frequency `|T_lag - T_spm|_F / |T_spm|_F` (`gap.by-frequency`). Note text: the frozen `lag` model has instant self terms; the grand plan's 18% was measured with trimmed dampers (expected here: 0.379, **measured**, and the same number in the Target plan).

#### 3. `e1-record-convergence` — E1: measured spectra converge as the record grows (minutes; judged)

Idealised machine, knobs at prior means, rig `{ fs: 125, sensorNoise: 0, driveLevel: 1, estimator: "welch" }`, noise drive. Durations `[16, 64, 256, 1024]` s, two rig seeds each (`seed`, `seed + 1`). For each run: `e = relativeError(rig.csd(FREQS), analyticPlant.csd(FREQS))`; `K = rig.diagnostics.last.effectiveAverages`. Mean of the two errors per duration.
| Metric | Kind | Definition |
|---|---|---|
| `e1.slope` | R | slope of `ln(error)` against `ln(K)` over the four durations (`linearFit`) |
| `e1.slope-deviation` | J `<= 0.1` | `|slope + 0.5|` |
| `e1.error-longest` | J `<= 0.08` | mean error at 1024 s (expected 0.057) |
| `e1.error.<duration>` | R | mean error per duration |
| `e1.measured-over-predicted` | R | at 1024 s, with the prediction of 4.4 from the analytic neural CSD |
| `e1.multisine-floor` | J `<= 2e-3` | multisine rig (`duration: 12`, `sensorNoise: 0`) against the analytic plant (extra criterion; expected 5e-9) |
| `e1.mar.error-longest`, `e1.mar.error.<duration>` | R | the same records through `estimator: "mar"` (re-estimated from `regionCsd` records; no new simulation is needed if the implementer keeps the records). Expected about 0.3: bias, not noise |
Series: error against K for Welch and MAR (`e1.welch`, `e1.mar`, log-log), the `K^-0.5` line through the first point (`e1.sqrt-law`).
Simulated time: 2 x (16 + 64 + 256 + 1024 + 4 x 2 settle) = 2736 s = 2.7 million steps: about 30 s (worst case 2 minutes), plus the Welch sums (0.2 billion multiply-adds). Smoke: durations `[8, 32]`, one seed.

#### 4. `e2-fit-parity` — E2: the machine in the loop recovers what the reference in the loop recovers (seconds; judged)

Three cases `i = 0, 1, 2`: `truth_i = truthVector(seed + i)` with `truth_i[planted] = 0.338` (as the spike's probe); `Y_i = targetCsd(stdTable(), truth_i)`. Fit A: a fresh `refPlant(stdTable())`. Fit B: `machinePlant(idealised)`. Both with `FIT_ANALYTIC`.
| Metric | Kind | Definition |
|---|---|---|
| `e2.max-knob-difference` | J `<= 0.01` | `max_i max_k |A_i.knobs[k] - B_i.knobs[k]|` |
| `e2.reference.max-error-vs-truth`, `e2.machine.max-error-vs-truth` | R | expected 5e-3 (prior pull at noise 0.003) |
| `e2.reference.evaluations`, `e2.machine.evaluations` | R | mean per fit |
| `e2.max-residual` | R | largest `FitResult.residual` |
Series for case 0: `e2.gains.true`, `e2.gains.reference`, `e2.gains.machine` (x = knob index 1..K), and the posterior sd of fit B (`e2.gains.sd`).
About 6 fits x 55 evaluations: under 5 s (worst case 20 s).

#### 5. `e3-planted-difference` — E3: a planted +0.338 on A{2} 4→3 is recovered (minutes; judged)

Part a (no scatter). `targets = plantedTargets(stdTable(), priorMeans)`. Realistic machine plant `m`; `raw = fitPair(m, targets, FIT_ANALYTIC)`; `cal = fitPair(await calibrate(m, refCsd0), targets, { ...FIT_ANALYTIC, startJacobian: raw.base.startJacobian })`, where `refCsd0 = await refPlant(stdTable()).csd(FREQS)` at prior means.
Part b (scatter). For `i = 0 .. 7`: `s = seed + i`; scattered machine level 1, seed `s`; `base_i = truthVector(s)`; `targets_i = plantedTargets(stdTable(), base_i)`; raw and calibrated `fitPair` as in part a.
| Metric | Kind | Definition |
|---|---|---|
| `e3a.deviation` | J `<= 0.05` | `|raw.difference - 0.338|` (uncalibrated, as the criterion is worded) |
| `e3a.recovered-difference`, `e3a.calibrated.deviation`, `e3a.transfer-error` | R | |
| `e3a.deviation.noise-0.01`, `.noise-0.001` | R | part a's raw fit repeated at two other fit noise levels (D8) |
| `e3b.max-deviation` | J `<= 0.12` | `max_i |cal_i.difference - 0.338|` (calibrated, D9) |
| `e3b.mean-difference`, `e3b.sd-difference` | R | calibrated |
| `e3b.raw.max-deviation`, `e3b.raw.mean-difference`, `e3b.raw.sd-difference`, `e3b.raw.in-band-count` | R | uncalibrated, same seeds; in band = within 0.12 |
| `e3b.transfer-error-mean`, `e3b.correction-norm-mean` | R | scattered machine against the reference; `CalibratedPlant.correctionNorm` |
| `e3.evaluations` | R | total plant runs |
Series: per-seed recovered difference, raw and calibrated (`e3b.raw`, `e3b.calibrated`), and the band `0.338 +- 0.12`.
Expected (**measured**, lumped): part a 0.334 on an exact machine; raw deviation +0.02 to +0.05 per 1% of systematic machine error (risk R2); the machine plan measured 0.33% for the default design, so about +0.01 to +0.02. Part b calibrated: sd 0.007 to 0.013, largest 0.015 to 0.04; raw: sd 0.07, about 7 of 8 in band.
Cost: 36 fits, about 1900 evaluations, 8 compiles: under 15 s (worst case 4 minutes). Smoke: 2 seeds in part b, no noise-level repeats.

#### 6. `e4-negative-controls` — E4: controls that must fail (minutes; judged)

Control `passive`: plant = `machinePlant(compileMachine(stdTable(), { idealised: true, isolation: 0 }))`; targets from the `lag` reference, base = prior means. Control `spm`: plant = idealised machine (isolation 1); targets from `plantedTargets(stdTable("spm"), priorMeans)`. Both `fitPair` with `{ ...FIT_ANALYTIC, maxIterations: 40 }`, no calibration.
| Metric | Kind | Definition |
|---|---|---|
| `e4.passive.residual`, `e4.spm.residual` | J `>= 0.10` | residual of the base fit: the machine cannot reproduce the data |
| `e4.passive.deviation`, `e4.spm.deviation` | J `>= 0.05` | `|difference - 0.338|`: E3's criterion fails |
| `e4.<c>.recovered-difference`, `e4.<c>.knobs-at-bound`, `e4.<c>.converged` (0 or 1), `e4.<c>.evaluations` | R | |
`pass = true` means "both controls failed as they must". The title and a note say so.
Expected (**measured**, lumped, bounds +-2): `spm`: residual 0.27, difference 0.000 with 6 knobs at a bound (-0.06 without bounds); `passive`: residual 0.82, difference 0.000. The spike's +0.07 was for a machine with trimmed dampers and is not expected here.
Up to 4 fits x 40 iterations x 13: 2100 evaluations: about 5 s (worst case 4 minutes). Smoke: `maxIterations: 6`.

#### 7. `e5-coupling-off` — E5: with the extrinsic followers off, regions are not coherent (minutes; judged)

Realistic machine. `on = all knobs +2`; `off = all knobs -32`; `prior = prior means`. Rigs use `{ applyLeadfield: false, addModelNoise: false }`, default sensor noise.
- Multisine rig, `duration: 12`: `regionCsd(FREQS)` at `on`, `off`, `prior`.
- Noise rig, `duration: 400`, Welch: `regionCsd(FREQS)` at `off` (399 segments, 378 effective averages; the estimator's own bias is about `1 / 378`, and the chance that the largest of 252 values exceeds 0.05 by chance is 1e-6).
| Metric | Kind | Definition |
|---|---|---|
| `e5.off.max-coherence` | J `<= 0.05` | `maxOffDiagonalCoherence`, noise rig, off |
| `e5.off.max-coherence-multisine` | J `<= 0.05` | multisine rig, off |
| `e5.on.max-coherence` | J `>= 0.2` | multisine rig, on (extra: shows the test can see coupling; expected 0.5) |
| `e5.prior.max-coherence` | R | expected 0.015 (D11) |
| `e5.off.crosstalk` | R | `max_{i != j, f} |T_hat_ij| / max_{i, f} |T_hat_ii|` from `measuredTransfer`, off |
| `e5.knobs-clamped` | J `<= 0` | 1 if `machinePlant.setKnobs(off); getKnobs()` returns anything above -30, else 0. The machine plan (1.3 items 1 and 3) says knobs are not clamped and -32 is "follower off"; this metric makes a silent clamp visible instead of letting the off state be a weak "on" state |
Series: largest off-diagonal coherence per frequency for on, off, prior.
Simulated time: 402 + 36 s: 0.44 million steps of the realistic machine: about 5 s (worst case 20 s). Smoke: noise record 40 s.

#### 8. `e6-identifiability` — E6: how well the spectra determine the gains (seconds; report only)

`sensitivity` (central, step 1e-4) of the reference plant, the idealised machine and the realistic machine at prior means.
Metrics (R) for each `p` in `reference`, `idealised`, `realistic`: `e6.<p>.sv-max`, `e6.<p>.sv-min`, `e6.<p>.condition`, `e6.<p>.planted-sd` (`posteriorSd` at noise 0.003 for the planted knob); `e6.idealised.sv-max-relative-difference` (against the reference, largest over the K values).
Series: `e6.<p>.singular-values` (x = 1..K, log y); `e6.reference.weakest-direction` (the last row of `rightVectors`).

#### 9. `isolation-sweep` — Powered against passive links (seconds; judged)

Idealised machines at `isolation` 1, 0.99, 0.9, 0.5, 0. `transferError(machine(iso), machine(1))` at prior means. For each: `fitPair` on `lag` targets (base = prior means), `maxIterations: 20`.
| Metric | Kind | Definition |
|---|---|---|
| `iso.0.9.transfer-error` | J `>= 0.20` | M4 |
| `iso.0.transfer-error` | J `>= 0.80` | M4 |
| `iso.0.99.transfer-error`, `iso.0.5.transfer-error` | R | |
| `iso.<v>.recovered-difference`, `iso.<v>.residual` for the five values | R | |
Expected (**measured**, lumped, follower gain 2): errors 0.058, 0.275, 0.64, 1.01; differences 0.334, 0.097, 0.026, 0.000, 0.000. Smoke: no fits.

#### 10. `follower-bandwidth-sweep` (minutes; report only)

Realistic machines with `followerBandwidthHz` 50, 100, 200, 500, 1000, 2000, 5000, Infinity. Metrics (R): `bw.<hz>.transfer-error` against the `lag` reference (`inf` for Infinity); for 200, 1000, 5000, Infinity: `bw.<hz>.deviation-raw`, `bw.<hz>.deviation-calibrated` (`fitPair`, base = prior means); `bw.required-for-1pct` (log-interpolated bandwidth where the error crosses 0.01; left out with a note if it never does). Series: error against bandwidth (log-log). Smoke: 200 and Infinity only.
Expected: the machine plan shortens the link lag to compensate the bandwidth to first order (its D-M8) and measured transfer errors 1.14%, 0.71%, 0.47%, 0.33%, 0.24% at 200 Hz, 500 Hz, 1 kHz, 2 kHz, 5 kHz. So the 1% crossing is expected near 250 Hz and the raw deviation of the planted difference at +0.01 to +0.05. For comparison (**measured**, lumped, bandwidth lag *not* compensated): error 3.0% at 1 kHz and 0.6% at 5 kHz, raw deviation +0.18 and +0.02, calibrated below 0.005 in both cases.

#### 11. `tolerance-monte-carlo` (minutes; report only)

Levels 0.5, 1, 2, 5 (% stiffness; `diameterPct = level / 4`, `damperPct = level`, `massPct = 0`), seeds `seed .. seed + 5`. For each machine: `base = truthVector(s)`, raw and calibrated `fitPair`.
Metrics (R) per level `l`: `tol.<l>.transfer-error-mean`; for `v` in `raw`, `cal`: `tol.<l>.<v>.mean-deviation`, `.sd-difference`, `.max-deviation`, `.in-band-fraction` (within 0.12), `.rms-gain-error` (base fit against `base`). Series: sd against level for raw and calibrated.
Expected (**measured**, lumped): raw sd 0.035, 0.07, 0.14, 0.19; calibrated 0.004, 0.007 to 0.013, 0.012, 0.030.
96 fits, about 5000 evaluations, 24 compiles: about 15 s (worst case 9 minutes). Smoke: level 1, 2 seeds.

#### 12. `record-length-sweep` — What record length a fit would need with a random drive (minutes; report only)

a. Surrogate: for `K` in 64, 256, 1024, 4096, 16384 and 4 seeds: `p = surrogateRig(idealisedPlant, spectra, { averages: K, seed })`; CSD error against the analytic plant; `fitPair(p, lagTargets, FIT_ANALYTIC)` deviation. Metrics (R): `rl.surrogate.<K>.csd-error`, `rl.surrogate.<K>.deviation-mean-abs`, `rl.surrogate.<K>.record-seconds` (`K * 1.056` s: 2 s segments at 50% overlap).
b. Time domain, idealised machine, noise rig, durations 16, 64, 256 s, one seed: Welch and MAR (pipeline and pooled) errors against the analytic CSD (`rl.welch.<d>.error`, `rl.mar-pipeline.<d>.error`, `rl.mar-pooled.<d>.error`); `rl.mar.projection-bias` (`marProjection` of the analytic spectrum, including the drive band weight and the sensor floor, against the analytic CSD; expected 0.22); `rl.mar-pooled.256.error-vs-projection`.
c. `rl.multisine.record-seconds` (12) and `rl.multisine.csd-error` for comparison.
Note text: the conclusion of D3. Smoke: K 64 and 256, one seed; duration 16.

#### 13. `reduced-variant` — Error of the one-resonator-per-region machine (seconds; report only)

`compileMachine(stdTable(), { variant: "reduced" })`. Metrics (R): `reduced.transfer-error`, `reduced.transfer-error-own-region`, `reduced.transfer-error-between-regions` (the project metric over all entries, over the entries with output region = drive region, and over the others; computed here from the two plants' transfers with `L = 10 I`; the machine plan asks that both part errors are printed and expects 0.116, 0.110, 0.97), `reduced.csd-error` against the `lag` reference; `reduced.deviation-raw`, `reduced.deviation-calibrated`, `reduced.residual` (`fitPair`). The machine's own checks `reduced-fit-error` and `reduced-fit-error-offdiag` are copied into the notes. If `compile` or `plant` throws, or the plant's knob ids differ from the reference's, the scenario reports the message as a note, leaves the fit metrics out and still ends with `pass = null` (criterion M5: reported, never judged).

#### 14. `calibration` — What the reference-point calibration does (seconds; report only)

One scattered machine (level 1, `seed`). `cal.raw.csd-error`, `cal.calibrated.csd-error` at the calibration table; `cal.correction-norm`; for knob distances `d` in 0.1, 0.25, 0.5, 1.0 (4 random directions each, `truthVector` with sd `d`): `cal.raw.csd-error.<d>`, `cal.calibrated.csd-error.<d>` against the reference at the same knobs. If `"calibrate" in machine` (CR4): the same numbers for `machine.calibrate(c, { accuracy: 0.001, seed })` as `cal.bench.*`, and `cal.bench.available = 1`; otherwise `cal.bench.available = 0` and a note. Series: error against distance for each variant.

#### 15. `rig-in-the-loop` — A fit with the measured rig in the loop (minutes; judged, extra criterion)

Realistic machine `c`. Rig: `{ ...defaultRig(), duration: 24 }` with `{ drive: "multisine" }` (4 measured periods per region). Protocol: `calRig = await calibrate(rig, refCsd0)` (1 run); `pair = fitPair(calRig, lagTargets, FIT_RIG)` (Jacobian measured once with step 0.2 and shared: 12 runs; then about 10 runs per fit). The same protocol with the analytic plant of `c` in place of the rig gives `pairA`.
| Metric | Kind | Definition |
|---|---|---|
| `ril.deviation` | J `<= 0.05` | `|pair.difference - 0.338|` |
| `ril.parity` | J `<= 0.02` | largest `|pair.planted.knobs[k] - pairA.planted.knobs[k]|` |
| `ril.evaluations`, `ril.machine-seconds` | R | rig runs and simulated model seconds (`rig.diagnostics`) |
| `ril.repeatability` | R | relative difference of two rig CSDs at the same knobs, divided by sqrt(2) (expected 1.2e-4) |
| `ril.sensor-noise-limit` | R | the sensor noise at which `posteriorSd` of the planted knob, with noise level = repeatability scaled linearly, reaches 0.05 |
Expected (**measured**, emulated): deviation 0.009 +- 0.002; about 34 runs; 820 model seconds = 0.82 million steps: about 10 s (worst case 35 s). Smoke: `maxIterations: 3`.

### 4.10 Which scenarios use which plant

| Scenario | Plant in the loop | Time simulation |
|---|---|---|
| `forward-match`, `spm-gap`, `e6-identifiability` | none (no fit); analytic plants | none |
| `e2-fit-parity`, `e4-negative-controls`, `isolation-sweep` | analytic: reference and idealised machine | none |
| `e3-planted-difference`, `follower-bandwidth-sweep`, `tolerance-monte-carlo`, `reduced-variant`, `calibration` | analytic machine (realistic, scattered or reduced), raw and calibrated | none |
| `e1-record-convergence` | measured rig, no fit | 2736 model s, idealised |
| `e5-coupling-off` | measured rig, no fit | 438 model s, realistic |
| `record-length-sweep` | surrogate rig (analytic transfer, sampled drive) in the loop; measured rig for three records | 342 model s, idealised |
| `rig-in-the-loop` | measured rig, multisine, in the loop | about 820 model s, realistic |

`npm run lab -- all`: about 12 000 analytic evaluations and 4.5 million time steps; estimated 2 to 3 minutes with the machine plan's cost estimates, 25 minutes in the worst case above.

---

## 5. Work packages

`exp-spectral`, `exp-rig` and `exp-fit` run in parallel and share no file. Each imports only `../../contracts` and `../../foundation`. `exp-scenarios` starts when the three are finished.

### WP `exp-spectral` — estimators, report writer, command-line core

- **Owns**: `src/experiment/spectral/`, `src/experiment/report/`.
- **After**: none. **Needs**: `foundation`.
- **Deliverables**: every file of sections 3.2 and 3.3 with the algorithms of 4.4, 4.8 and the rules of 3.3.
- **Unit tests to write**:
  - Welch: white-noise scale (variance 4, 200 000 samples: mean auto-spectrum within 2% of `4 / fs`); a cosine of amplitude 1 at 10 Hz, `fs = 125`, 2 s Hann segments gives exactly `L / (6 fs) = 1/3` at 10 Hz (1e-9; derivation: `(a^2/4) (sum w)^2 / (fs sum w^2)` with `sum w = L/2`, `sum w^2 = 3L/8`); Hermitian output; `welchInfo` gives `0.947 * segments` within 1% for Hann at 50% and exactly `segments` for a rectangular window without overlap; a record shorter than one segment uses one segment.
  - MAR: a seeded 2-channel VAR(2) with known coefficients, 100 000 samples: `marFit` recovers every coefficient within 0.02 and the noise covariance within 3%; `marSpectrum` of the true model equals the closed form `A^-1 Sigma A^-H / fs` to 1e-12; white-noise scale (2 channels, variance 4, 50 000 samples): mode `"pooled"` within 3% of `4 / fs`, mode `"pipeline"` between 1.02 and 1.11 times `4 / fs` (expected 1.064, the short-window bias of 4.8); pipeline window positions for `Ne = 500`, `w = 250` are 0, 31, 62, 93, 125, 156, 187, 218; `principalMode` on identical columns returns that column to 1e-10.
  - `marProjection`: for the spectrum of a known VAR(2), order 2 returns that spectrum to 1e-6 and order 4 too.
  - Coherence: two identical channels give 1; a diagonal CSD gives 0 off the diagonal.
  - Report: `pass` logic for `<=` and `>=`, `null` without thresholds, smoke mode, disclaimer first, NaN rejected, duplicate id rejected. Renderers: JSON round-trips; Markdown contains every metric id and the disclaimer.
  - `runCli` with a fake `CliApi` and an in-memory `CliIo`: `--list`; one scenario writes two files; `all` writes `2 * count + 2` files; exit codes 0, 1, 2.
- **Done when**: `npm run typecheck`, `npm run lint` and the unit tests pass; nothing under the two directories imports a Node built-in, `../target` or `../machine`.

### WP `exp-rig` — the virtual rig

- **Owns**: `src/experiment/rig/`.
- **After**: none. **Needs**: `foundation`.
- **Deliverables**: every file of section 3.4 with the algorithms of 4.1 to 4.3 and the surrogate of 4.7.
- **`testing/fakeMachine.ts`**: `makeFakeMachine(): { contraption: Contraption; simulate: MachineApi["simulate"]; transfer(freqs, knobs): CTensor }`. Two regions; each a critically damped unit `v'' + 2 v'/tau + v/tau^2 = (512 u + 40 exp(knob) v_other) / tau` with `tau = 0.004, 0.016` (one knob, prior mean 0, variance 1/16, bounds +-2), plus a second unit per region driven by the first as the readout (so the transfer falls as `f^-4`). `simulate` is an exact first-order-hold stepper with the conventions of D5: build the `(n + 2p)` square matrix `[[A dt, B dt, 0], [0, 0, I], [0, 0, 0]]` (`p` inputs), `E = expm(...)`, `F = E11`, `G1 = E12`, `G2 = E13`, `B0 = G1 - G2`, `B1 = G2`; `x[k+1] = F x[k] + B0 u[k] + B1 u[k+1]` with `u[steps] = u[steps-1]`; `readout[k]` from `x[k]`; `x[0] = 0` (the same scheme as machine plan 4.8). An option `{ hold: "zoh" }` of `makeFakeMachine` uses `c2d` instead. `transfer` uses `freqResponse`. The contraption is a literal object with `knobs`, `dynamics.regions`, `dynamics.leadfield = [[10, 0], [0, 10]]`, `dynamics.spectra` (`Gu = 1 / f`, `Gn = exp(-2) / f`, `Gs = exp(-2) / f`), other fields empty, cast to `Contraption`.
- **Unit tests to write** (all on the fake machine; inject `estimate` as a direct periodogram written in the test, so no file of `exp-spectral` is imported):
  - `synthNoiseDrive`: a flat spectrum `s0` gives sample variance `s0 * 2 * (band width)` within 3% on 2^18 samples; same seed gives the same array; zero outside the band (periodogram of the output).
  - `synthMultisine` and `lineAmplitudes`: amplitude and phase of each line recovered to 1e-10.
  - Multisine rig, `sensorNoise 0`: `csd` equals `T diag(Gu) T^H` lead-fielded plus `Gn`, `Gs` to 1e-6; `measuredTransfer` equals the fake transfer to 1e-6 including phase; the same two with the zero-order-hold fake machine and `hold: "zoh"`; with the wrong `hold` for the machine the CSD error is above 1e-4 (at `oversample: 8`); `settlePeriods: 0` gives an error above 1e-2.
  - Noise rig: error falls from 64 s to 1024 s by a factor between 3 and 5; `driveLevel` 1 and 100 give the same CSD to 1e-9 with `sensorNoise 0`; same seed twice gives identical bits; `freshSensorNoise` changes the second evaluation, `false` does not.
  - Cache: two `csd` calls at the same knobs make one measurement (`diagnostics.evaluations`).
  - `setKnobs` does not clamp (-32 is stored); wrong length throws.
  - Divergence: a fake machine made unstable (knob +6) gives `RigError` with code `diverged`.
  - `addModelNoise: false` and `applyLeadfield: false` give the region-space neural CSD; `applyLeadfield: false` with `addModelNoise: true` throws.
  - Surrogate: mean of `W` over 200 seeds is the identity within 3 standard errors; the same seed gives the same CSD at two knob settings' common part (check `W` through a diagonal toy transfer); relative error against the analytic CSD within 20% of the prediction of 4.4.
- **Done when**: typecheck, lint and unit tests pass; nothing under `src/experiment/rig/` imports `../target`, `../machine`, `../spectral` or a Node built-in.

### WP `exp-fit` — fit-back, Laplace terms, sensitivity, calibration

- **Owns**: `src/experiment/fit/`.
- **After**: none. **Needs**: `foundation`.
- **Deliverables**: every file of section 3.5 with the algorithms of 4.5 to 4.7 (sensitivity and calibration).
- **`testing/toyPlant.ts`**: `linearToy(seed, { F, M, K })`: `csd(theta) = S0 + sum_k theta_k D_k` with fixed random Hermitian `S0` (made positive by adding `3 I`) and `D_k`; knobs with prior mean 0, variance 1/16, bounds +-2; `transfer` absent; counts `csd` calls and records every knob vector it was evaluated at. `curvedToy`: the same with `exp(theta_k) - 1` in place of `theta_k`. `failingToy`: throws when any knob exceeds 1.
- **Unit tests to write**:
  - `hvec`: length `F M^2`; `|hvec(a) - hvec(b)| = ` Frobenius norm of `a - b` for Hermitian inputs (1e-12).
  - Linear toy, fixed noise: solution equals `(A^T A / sigma^2 + P0)^-1 A^T (y - s0) / sigma^2` to 1e-6; covariance equals `inv(A^T A / sigma^2 + P0)` to 1e-6 relative; `logEvidence` equals the exact Gaussian marginal `ln N(y; s0, sigma^2 I + A P0^-1 A^T)` to 1e-6; `evaluations` equals the toy's call count; the plant is left at the solution.
  - Curved toy: recovers a truth drawn with sd 0.25 to 1e-3 at noise 1e-4; `jacobianRefresh: Infinity` reaches the same answer within 5e-3 with fewer evaluations; `startJacobian` from a first fit saves exactly K evaluations in a second.
  - Start point: with the plant's knobs preset to the truth, the first evaluation is at the prior means; two fits from different preset states are bit-identical.
  - Bounds: a target whose optimum lies outside the box ends on the bound, every evaluated point is inside the box, `atBound` lists the knob.
  - Failing toy: the fit still returns, `failedEvaluations > 0`; a failure at the start point throws.
  - `"estimate"`: linear toy with `F = 42`, `M = 4`, `K = 3` and seeded Gaussian noise of relative level 0.02 added to the target (independent normal values on the `hvec` of the target): `noiseLevel` within 20% of 0.02; noise-free target: `noiseLevel` at the floor and the truth recovered to 1e-6.
  - `onIteration` is called once per trace entry after the first; costs in the trace do not increase.
  - Sensitivity on the linear toy: singular values equal those of `A / |y0|` to 1e-6 (central differences are exact for a linear plant); knobs restored.
  - Calibration: a toy with an offset: calibrated CSD equals the reference at `at` to 1e-13; frequencies that differ throw; `inner`'s knobs are restored after calibration.
- **Done when**: typecheck, lint and unit tests pass; nothing under `src/experiment/fit/` imports `../target`, `../machine`, `../rig`, `../spectral` or a Node built-in.

### WP `exp-scenarios` — wiring, scenarios, command line

- **Owns**: `src/experiment/index.ts`, `src/experiment/deps.ts`, `src/experiment/cli.ts`, `src/experiment/scenarios/`, and one appended line `lab-reports/` in `.gitignore`.
- **After**: `exp-spectral`, `exp-rig`, `exp-fit`. **Needs**: `foundation`, `target`, `machine-mechanics`, `machine-mapping`.
- **Deliverables**:
  - `deps.ts`: `export { target } from "../target"; export { machine } from "../machine";` (adjust the names to the real exports; nothing else in the category imports them).
  - `index.ts` as in 3.1. `rigPlant(c, rig) = createRig(c, rig, { simulate: machine.simulate, estimate: estimateCsd })`. `extras.rig` is the same with extras. `extras.record(c, rig, knobs)` creates a noise rig, sets the knobs if given, returns `record()`.
  - `scenarios/constants.ts`, `lab.ts`, `registry.ts`, and one file per scenario: `forwardMatch.ts`, `spmGap.ts`, `e1RecordConvergence.ts`, `e2FitParity.ts`, `e3PlantedDifference.ts`, `e4NegativeControls.ts`, `e5CouplingOff.ts`, `e6Identifiability.ts`, `isolationSweep.ts`, `followerBandwidthSweep.ts`, `toleranceMonteCarlo.ts`, `recordLengthSweep.ts`, `reducedVariant.ts`, `calibration.ts`, `rigInTheLoop.ts`. Each exports one `ScenarioDef` built exactly as section 4.9 states (ids, metric ids, thresholds, seeds, smoke sizes). `cost` is the class given in each heading.
  - `cli.ts`: a `CliIo` on `node:fs` and `console`; `process.exitCode = await runCli(process.argv.slice(2), experiment, io)`.
- **Rules**: thresholds are the constants of section 4.9; do not tune them. The three-phase structure of D10 is mandatory: a function that calls `fit` or `fitPair` takes no truth argument. Every scenario calls `ctx.progress` at least at each outer loop step. Every scenario adds a note with its evaluation count and, for rig scenarios, simulated seconds. A scenario that depends on behaviour the contract leaves open (`calibrate`, the reduced variant) follows the fall-back written in 4.9 and says so in a note.
- **Unit tests to write**: registry has the 15 ids in order with unique ids; `runScenario` of an unknown id rejects; `truthVector` is reproducible and respects the clip; `fitPair` on two toy targets returns the knob difference and passes the Jacobian on (evaluation count); each scenario's smoke run returns a report with `pass === null` and finite metrics (these need Target and Machine: they are integration tests and may take a minute).
- **Done when**: typecheck and lint pass; `npm run lab -- --list` prints 15 ids; `npm run lab -- spm-gap` writes two files and exits 0; every smoke run completes; the acceptance tests of section 6 pass. If a judged scenario fails, report the measured number; do not change a threshold, a seed or a definition.

---

## 6. Acceptance test specifications

Location: `tests/acceptance/experiment/`. Tests import `experiment` from `../../../src/experiment`, `target` from `../../../src/target`, `machine` from `../../../src/machine` (export name per the machine plan), foundation helpers from `../../../src/foundation`, and types from `../../../src/contracts`. They do not import deeper paths. One file per heavy scenario, so vitest runs them in parallel. Each test that runs a scenario sets its own timeout (third argument of `it`), given below.

Shared helpers the test author writes in `tests/acceptance/experiment/helpers.ts`:
- `relErr(a, b)` = foundation `relativeError`.
- `ideal()` = `machine.compile(target.requiredDynamics(target.defaultTable()), { ...machine.defaultParams(), idealised: true })`; `realistic()` without the override.
- `linearToyPlant(seed, size?)`: default size `F = 3` (4, 5, 6 Hz), `M = 2`, `K = 3`; `S0`, `D_k` from `createRng(seed)`: draw a complex `[F, M, M]` tensor `X` of standard normals, take `(X + X^H) / 2`; `S0` gets `+ 3 I`; `csd(theta) = S0 + sum theta_k D_k`; knobs `{ id: "k1".., priorMean 0, priorVar 1/16, min -2, max 2 }`; `transfer` absent; records every knob vector at which `csd` was called and counts `csd` calls, with a `reset()` that clears both.
- `hv(tensor)`: the real vector of section 4.5, written in the test from its definition (not imported).
- `addNoise(csd, level, rng)`: adds a Hermitian perturbation whose `hv` is independent normal with standard deviation `sigma = level * |hv(csd)| / sqrt(F M^2)`: each diagonal entry gets `sigma * normal()`; each entry above the diagonal gets `sigma / sqrt(2) * (normal() + i normal())` and the entry below it the conjugate.
- `metric(report, id)` returns the metric or fails the test with the id.

`A`, `y`, `s0` below: `A` is the real `[F M^2, K]` matrix with columns `hv(D_k)`; `y = hv(target)`, `s0 = hv(S0)`; `sigma = noise * |y| / sqrt(F M^2)`; `P0 = 16 I`. Call counts are taken after `reset()`, which the test calls once the target is made.

| Id | Criterion | Builds | Asserts |
|---|---|---|---|
| EST-white-welch | extra (units.ts 6) | 2 independent channels, `createRng(1)`, variance 4, 200 000 samples, `fs = 125`; `estimateCsd(.., PAPER_FREQS_HZ, { estimator: "welch", marOrder: 8 })` | mean over bins of each auto-spectrum within 2% of `4 / 125`; mean `|S_01|` below 5% of that; `freqs` echoed; every slice Hermitian to 1e-12 |
| EST-white-mar | extra (units.ts 6) | same data, first 50 000 samples: (a) `experiment.extras.marCsd(.., { order: 8, mode: "pooled" })`; (b) `estimateCsd(.., { estimator: "mar", marOrder: 8 })` | (a) mean auto-spectrum within 3% of `4 / 125` (measured 1.002); (b) between 1.02 and 1.11 times `4 / 125` (measured 1.062 to 1.065: the short-window bias `p M / w = 0.064` of the pipeline's method, section 4.8) |
| EST-line | extra | `x[j] = cos(2 pi 10 j / 125)`, 1000 samples, Welch | `S_00(10 Hz) = 1/3` to 1e-9 |
| EST-phase | extra (tensor.ts: first index unconjugated) | channel 1 = channel 0 delayed by one sample, white noise, 100 000 samples | `arg S_01(10 Hz) = +2 pi 10 / 125 = 0.503` within 0.05 rad, for `welch` and for `mar` |
| EST-var2 | extra | seeded VAR(2): `B1 = [[0.5, 0.2], [-0.1, 0.4]]`, `B2 = [[-0.3, 0], [0.1, -0.2]]`, noise covariance `[[1, 0.3], [0.3, 2]]` (spectral radius 0.59), 100 000 samples after discarding 1000; `fs = 125`; `estimateCsd(.., { estimator: "mar", marOrder: 2 })` | `relErr` against `A^-1 Sigma A^-H / fs` (computed in the test) at 4..45 Hz `<= 0.05` (measured 0.019) |
| EST-projection | extra | `experiment.extras.marProjection` with the closed-form spectrum of the same VAR(2), order 2 | `relErr` against the closed form `<= 1e-6` |
| RIG-default | extra | `experiment.defaultRig()` | `fs 125`, `estimator "welch"`, `marOrder 8`, `driveLevel 1`, `duration > 0`, `sensorNoise >= 0`, integer `seed` |
| RIG-like | extra (like with like) | `c = ideal()`; `r = experiment.extras.rig(c, { ...defaultRig(), duration: 12, sensorNoise: 0 }, { drive: "multisine" })`; both plants at prior means, then at `truth = 0.3 * (-1)^k` | (a) `machine.plant(c).csd` equals `T diag(Gu) T^H + Gn + diag(Gs)` built in the test from `plant.transfer` and `c.dynamics.spectra` to 1e-10; (b) `relErr(rig.csd, plant.csd) <= 2e-3` at both knob settings; (c) `r.outputs === plant.outputs`; `r.knobs` ids equal `plant.knobs` ids; `r.transfer === undefined`. Timeout 120 s |
| RIG-floor | extra | same rig with `oversample: 16`, and with `oversample: 4` | each `relErr <= 2e-3`; the three numbers are printed (expected 5e-9, 2e-11, 1e-6 if the stepper is exact and the hold is as the machine plan states) |
| RIG-leadfield | extra | table = `target.extras.withLeadfield(defaultTable(), target.extras.syntheticLeadfield(8, 4))`, idealised machine, multisine rig, `sensorNoise 0` | `rig.outputs === 8`; `relErr(rig.csd, plant.csd) <= 2e-3`. Timeout 120 s |
| RIG-determinism | extra (rule 5) | noise rig on `ideal()`, `duration: 16`, default sensor noise, twice with the same seed, once with another | same seed: identical `re` and `im` arrays; other seed: `relErr > 0.05` |
| RIG-drive-level | extra | noise rig, `duration: 16`, `sensorNoise 0`, `driveLevel` 1 and 100, same seed | `relErr <= 1e-8` |
| RIG-sensor-floor | extra | noise rig on `ideal()`, `duration: 240`, same seed, `sensorNoise` 0 and 0.4, `extras { applyLeadfield: false, addModelNoise: false }`, `regionCsd` | mean over bins and regions of the difference of auto-spectra within 10% of `0.4^2 / 125 = 1.28e-3`. (0.4 is the size of the signal itself: with a small value the signal-noise cross term of a 240 s record hides the floor; estimated scatter of this mean 1.3%.) |
| RIG-knobs | extra | rig on `ideal()` | `setKnobs` of all -32 then `getKnobs` returns -32; `setKnobs` of the wrong length throws |
| E1 | E1 | `rep = await experiment.run("e1-record-convergence")` | `rep.pass === true`; `e1.slope-deviation <= 0.1`; `e1.error-longest <= 0.08`; `e1.error.16 > e1.error.64 > e1.error.256 > e1.error.1024`; `e1.multisine-floor <= 2e-3`; a metric `e1.mar.error-longest` exists. Timeout 600 s |
| FIT-linear | extra | `p = linearToyPlant(7)`; `target = p.csd` at `[0.2, -0.1, 0.3]`; `res = await experiment.fit(p, target, { noise: 0.01 })` | `res.knobs` equals the closed-form MAP to 1e-6; `res.covariance` equals `inv(A^T A / sigma^2 + P0)` to 1e-6 relative; `res.logEvidence` equals `ln N(y; s0, sigma^2 I + A P0^-1 A^T)` to 1e-6; `res.evaluations` equals the plant's `csd` count; `p.getKnobs()` equals `res.knobs`; `res.residual` equals `relErr(csd(res.knobs), target)` to 1e-9; `res.converged`; `res.trace[0].knobs` all 0 |
| FIT-blind | extra (truth out of the fit) | two `linearToyPlant(7)`; before the fit one has knobs set to the truth, the other to `[1, 1, 1]`; same target | for both, the first recorded evaluation is at `[0, 0, 0]`; the two `res.knobs` arrays are bit-identical; `opts.start = [0.5, 0, 0]` makes the first evaluation `[0.5, 0, 0]` |
| FIT-fd-only | extra | a plant wrapper whose `transfer` throws | `fit` resolves (it never calls `transfer`) |
| FIT-bounds | extra | linear toy target at `[3, 0, 0]` (outside the box), `noise: 1e-4` | `|res.knobs[0] - 2| <= 1e-9`; every recorded `setKnobs` argument within `[-2, 2]` |
| FIT-estimate | extra | `linearToyPlant(7, { F: 42, M: 4, K: 3 })` on `PAPER_FREQS_HZ` (672 data values, so the estimate has a standard error of 3%); target = `addNoise(csd(truth), 0.02, createRng(3))`; `noise: "estimate"` | `res.noiseLevel` within 20% of 0.02. Noise-free target: knobs equal the truth to 1e-5 and `res.noiseLevel <= 1e-4` |
| FIT-iteration | extra | linear toy, `onIteration` collecting | called `res.trace.length - 1` times; `iteration` increases by 1; costs non-increasing; `res.iterations <= maxIterations` |
| E2 | E2 | `rep = await experiment.run("e2-fit-parity")` | `rep.pass === true`; `e2.max-knob-difference <= 0.01`; `e2.reference.max-error-vs-truth <= 0.05`. Timeout 300 s |
| E2-direct | E2 | in the test: truth = 0.2 on every knob and 0.338 on `A2[3<-4]`; `Y` from a reference plant; fits with a fresh reference plant and with `machine.plant(ideal())`, default options | largest knob difference `<= 0.01`. Timeout 300 s |
| E3 | E3 | `rep = await experiment.run("e3-planted-difference")` | `rep.pass === true`; `e3a.deviation <= 0.05`; `e3b.max-deviation <= 0.12`; metrics `e3b.raw.max-deviation`, `e3b.raw.in-band-count`, `e3a.calibrated.deviation` exist; the series `e3b.calibrated` has 8 points. Timeout 1200 s |
| E4 | E4 | `rep = await experiment.run("e4-negative-controls")` | `rep.pass === true`; `e4.passive.residual >= 0.10`; `e4.spm.residual >= 0.10`; `e4.passive.deviation >= 0.05`; `e4.spm.deviation >= 0.05`; both `recovered-difference` metrics exist. Timeout 600 s |
| E5 | E5 | `rep = await experiment.run("e5-coupling-off")` | `rep.pass === true`; `e5.off.max-coherence <= 0.05`; `e5.off.max-coherence-multisine <= 0.05`; `e5.on.max-coherence >= 0.2`; `e5.knobs-clamped === 0`. Timeout 900 s |
| E6 | E6 | `rep = await experiment.run("e6-identifiability")` | `rep.pass === null`; series `e6.reference.singular-values` has K = 12 finite positive values in descending order; `e6.reference.condition` equals first over last to 1e-9; `e6.idealised.sv-max-relative-difference <= 1e-3`. Timeout 300 s |
| E6-direct | E6 | `experiment.extras.sensitivity(target.referencePlant(defaultTable()), PAPER_FREQS_HZ)` | 12 singular values, descending, positive; the plant's knobs unchanged afterwards; a second call gives identical values |
| CAL-exact | extra (D9) | `inner = linearToyPlant(7)`; `ref` = its CSD at 0 plus a fixed Hermitian offset; `cal = await experiment.extras.calibrate(inner, ref)` | `cal.csd` at 0 equals `ref` to 1e-13; at `[0.3, 0, 0]` equals `inner.csd + offset` to 1e-13; `cal.correctionNorm > 0`; `inner.getKnobs()` unchanged by the calibration; other frequencies throw |
| LAB-registry | extra | `experiment.scenarios` | exactly the 15 ids of section 4.9 in that order; each `cost` is `instant`, `seconds` or `minutes`; `run("nope")` rejects with a message that lists ids |
| LAB-forward | extra (M2, M3 thresholds) | `run("forward-match")` | `pass === true`; `fm.idealised.transfer-error.lag <= 1e-6`; `fm.realistic.transfer-error.lag <= 0.01`. Timeout 300 s |
| LAB-gap | extra | `run("spm-gap")` | `pass === null`; `gap.lag-vs-spm` equals `relErr` of the two reference plants' transfers, computed in the test, to 1e-9; `notes[0] === experiment.extras.DISCLAIMER` |
| LAB-isolation | extra (M4 thresholds) | `run("isolation-sweep")` | `pass === true`; `iso.0.9.transfer-error >= 0.20`; `iso.0.transfer-error >= 0.80`. Timeout 600 s |
| LAB-reduced | extra (M5) | `run("reduced-variant")` | `pass === null`; either `reduced.transfer-error` is finite, or a note explains why it is absent. Timeout 300 s |
| LAB-rig-loop | extra | `run("rig-in-the-loop")` | `pass === true`; `ril.deviation <= 0.05`; `ril.parity <= 0.02`; `ril.evaluations <= 80`. Timeout 1200 s |
| LAB-smoke | extra | `run(id, { smoke: true })` for `follower-bandwidth-sweep`, `tolerance-monte-carlo`, `record-length-sweep`, `calibration` | each: `pass === null`; no metric has a threshold; every metric value finite; `notes[1]` contains "Smoke run"; at least one series. Timeout 600 s each |
| LAB-shape | extra | every report obtained in this file | for each metric with a threshold, `pass` equals the comparison recomputed in the test; `report.pass` equals the AND (or `null`); `seconds >= 0`; `scenario` equals the id |
| LAB-determinism | extra (rule 5) | `run("e2-fit-parity", { seed: 3 })` twice | every metric value identical. Timeout 600 s |
| LAB-progress | extra | `run("spm-gap", { onProgress })` | called with 0 first and 1 last; fractions never decrease |
| CLI-run | extra | `execFileSync("npx", ["tsx", "src/experiment/cli.ts", "spm-gap", "--out", tmp])` in `sim/` | exit code 0; `tmp/spm-gap.json` parses, `schema === 1`, `reports[0].scenario === "spm-gap"`, `disclaimer` present; `tmp/spm-gap.md` contains the title and the disclaimer. Timeout 120 s |
| CLI-list | extra | `... cli.ts --list` and `... cli.ts nope` | the first prints the 15 ids and exits 0; the second exits 2 |

Coverage of section 8 of the grand plan: E1 → `E1`; E2 → `E2`, `E2-direct`; E3 → `E3`; E4 → `E4`; E5 → `E5`; E6 → `E6`, `E6-direct`.

Run time of the whole directory, estimated: 2 to 4 minutes with the machine plan's cost estimates and up to 20 minutes in the worst case of 4.9, dominated by `E1`, `E3`, `E4` and `LAB-smoke`.

---

## 7. Risks and open questions

### R1. E3's second half passes only with calibration (measured; likelihood of a fail without it about 0.6)

See D9. The plan judges the calibrated machine and reports the uncalibrated numbers for the same seeds. If the owner wants the uncalibrated machine judged, the expected outcome is a fail by a small margin (largest of 8 deviations 0.13 to 0.19 against 0.12).

### R2. E3's first half depends on how good the realistic machine is (likelihood low)

It is judged uncalibrated. **Measured** on the lumped model, deviation of the planted difference per kind of systematic error: dampers +1% (transfer error 1.05%): +0.04 to +0.05; link sticks -1% (0.82%): +0.02 to +0.03; all masses +1% (0.26%): +0.02; an uncompensated extra follower lag of a 5 kHz bandwidth (0.61%): +0.02 to +0.03, of 1 kHz (3.0%): +0.18. So a machine that only just meets M3 (1%) can miss +-0.05; a machine within about 0.5% passes. The machine plan measured 0.33% for its default design (one-dimensional prototype) and its own tests assert 0.6%. The calibrated number is reported beside the judged one and is expected below 0.01 in every case. If the realistic machine came out near 1%, E3's first half could fail; the remedy is on the Machine side and nothing here hides it.

### R3. The rig relies on the machine plan's statement of the hold (likelihood low)

D5. The hold (first-order) and the timing of `readout` are stated in the machine plan, not in the contract. If the implementation differs, the multisine floor rises from 5e-9 to about 1.3e-3 at the default step (**measured**: 3.3e-4 at half the step, and the error goes with the square of the step). `RIG-like`, `RIG-floor` and `e1.multisine-floor` allow 2e-3 and print the number, so a mismatch is visible; the remedy is `RigExtras.hold` or a larger `oversample`.

### R4. Run time rests on estimates (likelihood medium that it is several times longer)

The machine plan estimates under 2 ms per analytic CSD and 6400 multiply-adds per time step, "estimates for JavaScript". With them `npm run lab -- all` takes 2 to 3 minutes. With 0.1 s per CSD and 40 µs per step it takes 25 minutes; `e3`, `tolerance-monte-carlo` and `e4` dominate. Levers that do not touch a judged definition: `jacobianRefresh: 2` in `FIT_ANALYTIC` (**measured**: same answer to 1e-6, fewer evaluations when a fit takes more than 4 iterations); fewer seeds in the report-only scenarios. The acceptance test timeouts are generous on purpose.

### R5. A random-drive rig cannot be used for fits (measured, certain)

D3. This is a property of spectral estimation, not a defect. It is reported by `record-length-sweep`. It also says something about the pipeline: a real recording gives about 50 averages, so the *target* of a real fit has an error of tens of percent. The machine replaces the model evaluation, not the data; parity (E2) is about giving the same answer as the digital model on the same target.

### R6. The MAR estimator is not verified against SPM (likelihood of a visible difference: medium)

No SPM output is in the repo. Known differences, all stated in 4.8: least squares instead of SPM's Bayesian shrinkage; unbiased residual covariance; two-sided scale; the conjugate in the principal-mode step. MAR is report-only everywhere.

### R7. Only the extrinsic gains are fitted (certain)

SPM's stage 02 estimates about 179 parameters (intrinsic gains, time constants, delays, innovation and noise spectra, lead-field parameters). Here they are fixed at the true values on both sides. Recovery numbers are therefore optimistic compared with the paper's fits, for the digital reference and the machine alike. Parity is not affected. A machine that could adjust those parameters would need more knobs than the contract defines.

### R8. Fits can wander into unstable tables (likelihood low inside +-2 for 4 regions)

The analytic CSD of an unstable linear system exists but is not physical; a measured rig diverges and the fit treats that run as a failed evaluation. Scenarios with a machine in the loop note `min zeta` from `machine.modes` at the solution when it is below 0.05.

### R9. The reference-point calibration uses the digital reference once

It needs one digital CSD evaluation per machine, at the default table. That does not defeat the purpose (a fit needs about 50 evaluations per recording, the calibration one per machine), but it does mean the machine's absolute accuracy is never tested by E3's second half, only its accuracy for changes. `forward-match`, `tolerance-monte-carlo` (raw columns) and `calibration` report the absolute numbers.

### R10. Sensor dynamic range is a real requirement (measured)

D4: a fit with finite-difference gradients failed at 52 dB and worked at 72 and 80 dB with 4 periods per region. The default 80 dB is a choice. `rig-in-the-loop` reports the limit.

### R11. Statements of other plans this plan relies on

Machine plan: export `machine`; `plant(c).csd` includes `Gn` and `Gs`; knob ids and order equal the dynamics' knobs; knobs are not clamped and -32 is "off"; first-order hold; tolerance draws only for a realistic (not idealised) machine; the reduced variant keeps the same knobs. Target plan: knob ids, prior variance 1/16, bounds +-2, `L = 10 I`, `extras.delayGaps`, `extras.noiseShare`, the `spm` plant throws for strong knobs (the E4 `spm` control builds its two targets at knobs 0 and +0.338 only, where it converges). `RIG-like`, `E5` (`e5.knobs-clamped`) and `LAB-gap` check the ones that matter. The plans were written in parallel and may have changed after this one was written.

### R12. The pipeline's MAR estimate is biased in two ways (measured, certain)

Model-order bias: 22% against the analytic CSD at 125 Hz, order 8, with infinite data (order 16: 18.5%, order 32: 11%). Short-window bias: about `p M / w` upwards (6% for 2 channels, 13% for 4 channels with 2 s windows). Together 30 to 34% on the default machine. A fit that used MAR spectra on the data side and analytic spectra on the model side would carry this as a model error. SPM has an option to pass the model through the same MAR step (`spm_csd_mtf.m:147-160`, used when `M.p` is set; `spm_dcm_csd.m` does not set it). Not implemented here; `record-length-sweep` reports the bias.

### Open questions for the owner

1. E3 under 1% scatter is judged with a one-time calibration of each machine against the digital reference at the default table, and the uncalibrated result is reported beside it. Accept, or judge the uncalibrated machine (expected: a narrow fail)?
2. "1% stiffness scatter" is taken as rod diameter 0.25%, damper 1%, mass exact, as in the spike. Accept?
3. E5 is run with all extrinsic gains at +2 as the "on" state, because at prior gains the coherence between regions is already 0.015. Accept?
4. Fits with a measured rig use a known periodic drive, one region at a time, and compute the cross-spectrum from the measured transfer. A random drive would need more than 10^7 averages per measurement. Accept this as the machine's measuring procedure?
5. Default sensor noise is 80 dB below the signal. Is that the class of sensor you have in mind?
6. The standing gap to SPM under the frozen `lag` model is 38%, not 18% (the Target plan raises the same point). E4's quoted "+0.07" will not be reproduced; the control still fails as required.

### Contract change requests (the plan works without each)

| # | File | Change | Without it |
|---|---|---|---|
| CR1 | `contracts/experiment.ts`, `RigConfig` | add `drive?: "noise" \| "multisine"` (default `"noise"`) | the multisine rig is reached through `experiment.extras.rig`; `rigPlant` is always the noise rig |
| CR2 | `contracts/machine.ts`, comment on `MachineApi.simulate` | state what the machine plan states in its 1.3 item 4: the drive samples are joined by straight lines (first-order hold); `readout[r][k]` is the response at `t = k dt`; the machine starts at rest; `knobs` are used as given | the rig follows the machine plan (`RigExtras.hold = "foh"`); `RIG-floor` measures the agreement; a wrong hold costs about 1.3e-3 |
| CR3 | `contracts/plant.ts`, comment on `KnobSpec.min/max` and `Plant.setKnobs` | state what the machine plan states in its 1.3 items 1 and 3: `min`/`max` bound the fit and the sliders; `setKnobs` and `simulate` accept values outside them without clamping; -32 means the follower is off | E5 carries the judged metric `e5.knobs-clamped`, so a clamp shows as a failed E5 with its cause named |
| CR4 | `contracts/machine.ts`, `MachineApi` | add optional `calibrate?(c: Contraption, opts: { accuracy: number; seed: number }): Contraption`: bench trim of every unit (mass and damper trim from its response with all followers at zero) and of every follower gain, each to relative accuracy `accuracy` | the `calibration` scenario shows the reference-point calibration only |

The Viewer plan asks for plot hints on `Report.series` (its C1) and for the rig's time series (its C4). Both are served without a contract change: series objects carry `xLabel`, `yLabel`, `yScale` (`SeriesEx`), and `experiment.extras.record` returns a record.

---

## Appendix A. Numbers measured while planning

Model: lumped lag machine from `oracle/spike/spike.py` (follower gain 2, 20 g, `L = 10 I`), default H1 table, 42 bins, fit as in 4.6 (numpy prototype; bounds off unless stated; fit noise 0.003 unless stated). The scripts were throw-away and are not in the repository.

| # | Quantity | Value |
|---|---|---|
| G1 | Lumped lag machine against the spike's `machine(lag_as_delay=True, damper_trim=False)` | 1.6e-16 |
| G2 | `lag` against `spm` transfer; with trimmed dampers | 0.379; 0.183 |
| G3 | Signal share of the CSD norm at `L = 10 I`; at `L = I` | 0.879; 0.054 |
| G4 | Region signal RMS, `Gu = 1/f` on 1.5 to 47 Hz | 0.40 model volts |
| G5 | Singular values of the sensitivity | 0.060 0.059 0.059 0.0057 0.0050 0.0049 0.0048 0.0047 0.0040 0.0030 0.0030 0.0030 |
| F1 | Planted +0.338 on the exact machine at fit noise 0.01 / 0.005 / 0.003 / 0.002 / 0.001 | 0.297 / 0.327 / 0.334 / 0.336 / 0.3376 |
| F2 | Evaluations per fit, fresh Jacobian / every 2nd / every 4th / once | 53 / 50 / 38 / 34 (answers equal to 0 / 9e-7 / 2e-5 / 1.3e-3) |
| F3 | `"estimate"` on exact-family data | noise level reaches the floor 1e-6; truth recovered to 2e-9; 66 evaluations |
| T1 | 1% scatter, 32 seeds, no calibration: sd; share inside +-0.12; largest of first 8 | 0.067 to 0.073; 0.91; 0.127 to 0.191 |
| T2 | Same, reference-point calibration | sd 0.007 to 0.013; largest of 32: 0.039 |
| T3 | Same, link-gain trim only / full bench trim at 0.1% | sd 0.052 / 0.009 |
| T4 | No calibration at 0.5 / 2 / 5%: sd | 0.035 / 0.136 / 0.186 |
| T5 | Reference-point calibration at 0.5 / 2 / 5%: sd | 0.004 / 0.012 / 0.030 |
| T6 | `"estimate"` on the uncalibrated 1% machine: mean deviation | -0.145 |
| T7 | Calibrated CSD error at knob distance 0.1 / 0.25 / 0.5 / 1.0 (raw 1.5%) | 0.02% / 0.05% / 0.12% / 0.36% |
| Y1 | Systematic errors, raw deviation of the planted difference | see R2 |
| S1 | Welch 2 s Hann, error at K = 31 / 127 / 511 / 2047; slope | 0.377 / 0.179 / 0.091 / 0.046; -0.501 |
| S2 | Welch bias floor, 1 / 2 / 4 / 8 s segments | 1.2% / 0.30% / 0.074% / 0.018% |
| S3 | Surrogate K-average plant, CSD error at K = 64 / 1024 / 16384 / 65536 | 0.22 / 0.055 / 0.013 / 0.0068 |
| S4 | Same, planted-difference error sd, frozen drive | 0.05 to 0.27, no trend |
| S5 | MAR(8): pipeline windows / one model / population projection, against analytic | 0.30 to 0.34 / 0.22 / 0.221 |
| S6 | Pooled MAR against the projection at 256 / 2048 / 8192 s | 5.7% / 1.8% / 0.85% |
| M1 | Multisine, exact zero-order-hold stepper with `sinc` correction, oversample 16 / 8 / 4 / 2 | 7.9e-9 / 4.6e-7 / 1.8e-5 / 9.6e-4 |
| M2 | Same without the `sinc` correction, oversample 16 | 3.3e-4 |
| M1b | Multisine, exact first-order-hold stepper with `sinc^2` correction, oversample 16 / 8 / 4 / 2 / 1 | 2.3e-11 / 5.1e-9 / 9.6e-7 / 1.5e-4 / 1.7e-2 |
| M2b | Same at oversample 16 with no correction / with the zero-order correction | 6.5e-4 / 3.3e-4 |
| E1 | MAR white-noise scale (2 channels, order 8): pipeline mode / one model on 50 000 samples | 1.064 / 1.002 times `s^2 / fs` |
| E2 | Acceptance cases checked in numpy: cosine line; delayed-copy phase (Welch, MAR); VAR(2) through the pipeline at order 2 | 0.33333 (1/3); 0.5028, 0.5027 rad (0.5027); 0.019 |
| M3 | Settle 0 / 1 / 2 periods (zero-order-hold stepper, oversample 16) | 0.116 / 7.9e-9 / 7.9e-9 |
| M4 | Sensor noise to CSD error, one period | `5.8 * sensorNoise` |
| M5 | Rig-in-the-loop emulation, Jacobian once (step 0.2), 4 periods, sensor 4e-5 / 1e-4 / 1e-3 | -0.0085 +- 0.0018 / -0.010 +- 0.005 / -0.31 (fails); 34 runs per pair |
| C1 | E4 `spm` data, lag machine, bounds +-2 | residual 0.27, difference 0.000, 6 knobs at a bound |
| C2 | E4 passive machine | residual 0.82, difference 0.000 |
| C3 | Isolation 0.99 / 0.9 / 0.5 / 0: transfer error; recovered difference | 0.058 / 0.275 / 0.64 / 1.01; 0.097 / 0.026 / 0.000 / 0.000 |
| C4 | Largest coherence between regions, all gains at 0 / +1 / +1.5 / +2 | 0.015 / 0.099 / 0.23 / 0.52 (stable: -17.5 1/s at +2) |

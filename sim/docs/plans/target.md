# Plan: TARGET (L0 to L1) — DCM table, digital reference, oracle, SPM loader

Review unit: `target`. Work packages: `target-oracle`, `target-model`, `target-matloader`.
Planner run: 2026-12-17. SPM source read at `github.com/spm/spm` commit `8ea577ddb2e635f05a03521953cd34da3339da61` (HEAD of `main` that day). Every citation below is `file:line` in that commit (file-local line numbers).

Paths in this plan are relative to `sim/` unless they start with `/`.

---

## 1. Scope and boundaries

### In scope

1. `src/target/` implements `TargetApi` (`src/contracts/target.ts`):
   - `defaultTable` for 2 to 8 regions, mask presets `H1`, `chain`, `hub`, `full`, four delay models.
   - `knobsOf` in a fixed order.
   - `requiredDynamics` for `none`, `lag`, `pure` (throws for `spm`).
   - `referencePlant` for all four delay models.
   - `loadSpmMat` for MAT v5 files (uncompressed `-v6` and compressed `-v7`); clear error for v7.3 and v4.
2. `oracle/dcm_oracle/`: an independent numpy implementation of the same equations, run with `uv`, that writes golden fixtures.
3. `fixtures/target/`: golden JSON fixtures, synthetic `.mat` fixtures, and a drop folder for real SPM25 files.

### Out of scope

- Nonlinear time integration of `spm_fx_cmc`. Only the linearisation at `x = 0` is used (spectral DCM uses nothing else: `spm_dcm_mtf.m:63-89`).
- Fitting (Experiment). Machine design (Machine). No physical units: everything here is model time and model volts.
- SPM spatial model `ECD` (needs a head model). Trial-specific effects (`B`, `N`, `M` with a non-empty design `xU.X`).
- `oracle/spike/` is not edited. It stays as the record of Step 0a.

### Imports allowed

`src/target/**` imports only `../contracts` (or `../../contracts`) and `foundation` through its `index.ts`. `src/target/mat/**` imports nothing but `fflate` (see section 7, dependency) and contract types.

### Facts measured for this plan (numpy, 4-region H1 table at SPM prior values, 42 bins 4 to 45 Hz)

These numbers were computed with a scratch general-N reference written for this plan and checked against `oracle/spike/spike.py` (Jacobian identical to 0.0; `transfer_true_delay` identical to 1.3e-16).

| Quantity | Value |
|---|---|
| Largest real part of an eigenvalue, `none` / `lag` (augmented) / `spm` / SPM first-order operator | -32.5969 / -31.6043 / -30.5991 / -30.6195 1/s |
| Gap `none` vs `spm` (spike: 0.289) | 0.28863 |
| Gap SPM first-order operator vs `spm` (spike: 0.188) | 0.18791 |
| Gap "every term delayed, pure delays" vs `spm` (spike: 0.174) | 0.17385 |
| **Gap contract `lag` vs `spm`** | **0.37891** |
| **Gap contract `pure` vs `spm`** | **0.37238** |
| Gap contract `lag` vs contract `pure` | 0.021014 |
| Gap contract `lag` vs `none` | 0.19601 |
| Gap spike machine with lag followers **and trimmed dampers** vs `spm` | 0.18330 |
| Robbins-Monro loop of `spm_dcm_delay` | 60 outer iterations, at most 22 series terms |
| Eigen route vs direct solve, same matrices | 4.6e-10 (`none`), 4.7e-11 (`spm`); up to 4.1e-7 on a random 8-region chain (cond(V) = 1.8e10) |
| Noise share of the CSD, `L = I` / `L = 10 I` | 0.960 / 0.157 |
| Band power per region at `L = 10 I` | 6.0 (SPM scales data to about 8: `spm_dcm_csd.m:161`) |
| Planted +0.338 on A{2} 4->3 changes the `lag` transfer / CSD by | 6.7e-4 / 1.3e-3 (relative) |
| SPM's finite-difference sigmoid slope vs the analytic slope | -4.2e-9 relative |

The two bold rows are new and matter outside this category; see section 2, decision D2, and section 7, risk R1.

---

## 2. Key decisions

### D1. Exact definition of the four delay models

All four share the same no-delay linearisation `J0`, `B`, `C` (section 4.4).

- `none`: `T(f) = C (sI - J0)^-1 B`, `s = i 2 pi f`.
- `lag` and `pure`: an **elementwise delay kernel** on the entries of `J0` that are directed links:
  `T(f) = C (sI - J0 o H(s))^-1 B`, `H(s)[i][j] = h(s, Dc[i][j])`, with `h = 1/(1 + s d)` for `lag`, `h = exp(-s d)` for `pure`, and `h = 1` where `Dc = 0`.
  The **contract delay matrix** `Dc` is non-zero only on entries (current row of population p in region t, voltage column of population q in region s):
  - `t != s`: `Dc = 0.008 * exp(D[t][s])` seconds (extrinsic);
  - `t == s` and `p != q`: `Dc = 0.001 * exp(D[t][t])` seconds (intrinsic);
  - `t == s` and `p == q`: `Dc = 0` (the population's own restoring term `-1/tau^2` and its self-inhibition are instant).
  All other entries (the `1` from voltage to current, the damping `-2/tau`) are instant.
- `spm`: SPM's operator. `Jd = Q J0`, `Bd = Q B` with `Q` from the port of `spm_dcm_delay` (section 4.8), then the eigen route of `spm_dcm_mtf` with its conditioning (section 4.7).

Reason: this is the grand plan's owner decision D1 = a. It is exactly what a follower of finite bandwidth on each directed link does.
Rejected: delaying the restoring term as SPM does (`spm_dcm_delay.m:78-81` gives 1 ms to every pair of different states in one region, so the entry `(current p, voltage p)` is delayed). A spring cannot do that, and the contract comment on `Link` fixes the left-hand side as instant.

### D2. The standing gap to SPM is 38%, not 18% (owner-level finding)

With self terms instant, `lag` is 0.379 from SPM's operator and `pure` is 0.372. The spike's 0.188 and 0.174 are for variants that also delay each population's own restoring and self-inhibition term by 1 ms (the SPM first-order operator; and pure delays on every Jacobian entry). The spike's "machine with lagging followers vs SPM operator: 18%" used `damper_trim=True`, which emulates that 1 ms self delay as a lighter damper. The frozen `lag` model has no trim.

Consequences in this plan:
- Criterion T2 is met with the **spike's definitions**, kept as two diagnostic variants: `spm1` (first-order operator, `spm_dcm_delay.m:127-130`) and `allDelayed` (pure delay on every entry, with SPM's delay matrix). They are not `DelayModel` values.
- The contract-model gaps (0.379, 0.372, 0.021, 0.196) are computed by the oracle, stored in the fixture manifest, and exposed in TypeScript through `target.extras.delayGaps`. The viewer's "standing gap to SPM's delay operator" should show `lagVsSpm`.
- Criterion E4 quotes "+0.07 for the planted +0.338" from the trimmed spike machine. Under the frozen `lag` model that number will be different. The Experiment planner must not copy 0.07 as an expectation.

Rejected: quietly adding the damper trim to `lag`. It changes the frozen equation in `Link`.

### D3. How each model's transfer is computed (TypeScript reference)

| Model | Route | Why |
|---|---|---|
| `none`, `lag`, `pure` | One complex solve of size 8N per frequency on `sI - J0 o H(s)` (first-order form, SPM state order). | Exact, no eigenvectors, 4-region case costs well under 10 ms for 42 bins. Verified equal to the second-order population form to 2.9e-15 over 12 random tables. |
| `lag`, state space | `stateSpace()` also returns the augmented matrix with one lag state per delayed link, for eigenvalues and for anyone who wants to time-step. Its transfer equals the route above to 4.8e-16. It is **not** used for `transfer()`: for the 8-region `full` preset it has 336 states. |
| `spm` | Direct solve with `Jd`, `Bd`, **plus** the conditioning as a correction summed over eigenmodes (section 4.7). | In exact arithmetic this is SPM's formula. Numerically, SPM's own route `C V diag(1/(s - s_k)) pinv(V) Bd` loses `cond(V) * eps`: measured 4.6e-10 at defaults and 4.1e-7 on a random table. Two different eigen solvers could not agree to 1e-8 (T1) on it. In the split form the eigenvectors only multiply `exp(Re lambda_k)`, which is below 1e-13 for a stable table. |

Rejected: lag states for `transfer()` (slow, no gain); raw eigen route as the primary (cannot meet T1); skipping SPM's conditioning when stable (not SPM's formula; wrong when a table is unstable under `spm`).

### D4. The oracle uses a different formulation

- TypeScript: `J0` ported row by row from the equations of `spm_fx_cmc`, first-order form, elementwise kernel.
- Oracle: a link list, second-order population form `Z(s) v = b u` (as the spike's `transfer_true_delay`), and its own augmented state space as a self-check.
- Criterion T3 test: a third assembly, written inside the acceptance test from `RequiredDynamics` alone.

The three share only sections 4.1 to 4.10 of this plan. The oracle author must not read `src/target/`; the TypeScript authors must not read `oracle/dcm_oracle/`. Both may read `oracle/spike/`.

### D5. Default lead field: source space, scale 10

`defaultTable` returns `L = 10 * I_N` (N modes, mode m = region m), `J = [0,0,1,0,0,0,0,0]` per region (`spm_L_priors.m:112`), `c` of length N.
- Scale 10 gives noise share 0.157 and a per-region band power of 6.0, which is where SPM's own data scaling puts real fits (`spm_dcm_csd.m:161`). At scale 1 the noise share is 0.96 and the knobs are unidentifiable (spike).
- Source space, because every spike threshold used in section 8 of the grand plan was measured with `L = 10 I`, and because the machine reads region signals and the lead field is applied digitally.
- For the paper's 8 modes there is no real lead field in the repo. `extras.syntheticLeadfield(8, N)` gives a deterministic 8 x N matrix with orthonormal, zero-mean columns (DCT-II columns 1..N, section 4.11) times the scale. Orthonormal columns leave the signal norm unchanged (checked: 2.0527 for both). `extras.withLeadfield(table, L)` installs it and resizes `c`.

Rejected: a random 8 x 4 default (non-reproducible meaning), unit scale (unidentifiable).

### D6. Knob order and ids

Knobs are the in-mask entries of `A[0..3]`. Order: class `c = 0,1,2,3`; inside a class, source ascending, then target ascending. This is `spm_vec` order of `P.A{c+1}`, so it is the order of the 12 gains in SPM's `Ep` and `Cp`. Id: `"A" + (c+1) + "[" + (target+1) + "<-" + (source+1) + "]"`, 1-based as in the paper, for example `A2[3<-4]`.
For the default table the 12 ids are, in order:
`A1[4<-1] A1[4<-2] A1[3<-4] A2[4<-1] A2[4<-2] A2[3<-4] A3[4<-3] A3[1<-4] A3[2<-4] A4[4<-3] A4[1<-4] A4[2<-4]`.
`priorMean = 0`, `priorVar = 1/16` (`spm_cmc_priors.m:80-81`), `min = -2`, `max = 2`.
Bounds: 8 prior standard deviations. They do not guarantee stability: with all knobs at +2 the `lag` model is unstable for 8-region `H1` and `hub` (largest real part +2.2 and +5.8 1/s). `extras.stability` reports it.

Note: the spike's `KNOBS` list uses a different order for the backward classes. Nothing depends on the spike's order.

### D7. Presets for N regions (1-based region numbers; backward mask = transpose of forward)

| Preset | Forward links (source -> target) | Knobs | N = 4 |
|---|---|---|---|
| `H1` | `s -> N` for `s = 1..N-2`, and `N -> N-1` | `4(N-1)` | 1->4, 2->4, 4->3 (the paper's) |
| `chain` | `i -> i+1` for `i = 1..N-1` | `4(N-1)` | |
| `hub` | `i -> N` for `i = 1..N-1` | `4(N-1)` | |
| `full` | every ordered pair `s != t` | `4N(N-1)` | 48 knobs |

All presets are stable at prior values for N = 2..8 under `none`, `lag` and `spm` (largest real part between -29.7 and -33.7 1/s; measured for every combination). Region names: the paper's four names for (N = 4, `H1`), otherwise `R1..RN`.

### D8. Lateral reduction

`spm_fx_cmc.m:78-81`: in each class, if both `A{i}(t,s)` and `A{i}(s,t)` exceed `exp(-8)`, both are divided by 5. The reference applies it by value, as SPM does. In `requiredDynamics` the factor is folded into `rate0` (it cannot flip while a knob stays above `-8 - ln(200) = -13.3`; the knob range is -2..2). Only `full` and hand-edited masks trigger it.

### D9. Entries outside the mask are exactly zero

The contract says they are ignored. SPM keeps them at `exp(-32) * E = 2.5e-12` (`spm_cmc_priors.m:80`), a relative effect below 1e-16. The loader writes -32 into the table for such entries, and the model ignores them.

### D10. Extras beside `TargetApi`

`src/target/index.ts` exports one object, `target`, typed `Target extends TargetApi`. It adds a member `extras` and narrows three return types. This needs no contract change and gives other categories the things the frozen API has no slot for: the table's knob values, a table with new knob values, the state space, stability, the delay gaps, the CSD builder and the low-level MAT reader. See section 3.

### D11. MAT loader support

- Supported: MAT v5 little-endian; uncompressed (`-v6`, which is SPM's default: `spm_defaults.m:49`) and compressed (`-v7`, zlib through `fflate`). Classes: double, single, all integers, logical, char, sparse, cell, struct. Objects and function handles are skipped as opaque values.
- Clear errors: v7.3 (HDF5), v4, big-endian, truncated or corrupt, no `DCM` variable, model not `CMC`, spatial model `ECD`, trial-specific effects, custom `M.pF` rates.
- Rejected: an HDF5 reader (large; SPM does not write 7.3 by default); an own inflate (fflate is 8 kB, already present transitively).

### D12. An `spm` table that does not converge raises an error

`spm_dcm_delay` stops after 256 outer iterations whether or not it met its tolerance. Measured: with all 12 knobs at +1.5 it returns an operator with an eigenvalue of 4.5e85. `referencePlant` with `delayModel: "spm"` throws `TargetError` code `spm-delay-not-converged` (or `spm-delay-not-finite`) in that case. `extras.spmDelayInfo` reports the iteration counts. Only `extras.spmPredict` (reproducing a loaded SPM fit) accepts an unconverged operator, because SPM itself did.

### D13. Analytic sigmoid slope everywhere, with an SPM-difference switch for file comparison

SPM differentiates numerically (`spm_fx_cmc.m:207`, `spm_diff.m:39` `dx = exp(-8)`, `spm_diff.m:171` forward difference). The slope it gets is `(1/(1+exp(-R dx)) - 1/2)/dx`, 4.2e-9 below `R/4`. The reference uses `R/4`. `extras.spmPredict` uses the finite-difference value so that a comparison with SPM's stored prediction is not limited by it.

---

## 3. Module layout

```
src/target/
  index.ts                 target-model     the only public entry
  model/                   target-model
    types.ts               public extra types and internal types
    errors.ts              TargetError
    constants.ts           SPM fixed values, each with its citation
    numerics.ts            the only file that imports foundation
    presets.ts             maskPreset
    table.ts               defaultTable, validateTable, cloneTable, parseTable, withKnobs, withDelayModel, withLeadfield, syntheticLeadfield
    knobs.ts               knobEntries, knobsOf, knobValues, knobIndex, perturbKnobs
    rates.ts               effective parameters from a table
    jacobian.ts            J0, B, C (first-order form, SPM state order)
    delayMatrix.ts         contractDelayMatrix, spmDelayMatrix
    spmDelay.ts            port of spm_dcm_delay
    transfer.ts            transferElementwise, transferSpm, transferEigRaw
    spectra.ts             spectralModel, csdFromTransfer
    links.ts               populations, links, drives, readout -> requiredDynamics
    statespace.ts          stateSpace, stability, delayGaps, noiseShare
    plant.ts               referencePlant
    spmPredict.ts          prediction for a loaded SPM fit
    *.test.ts              unit tests beside the code
  mat/                     target-matloader
    index.ts               loadSpmMat, readMat
    types.ts               MatValue, MatError, SpmFitDetailed, SpmExtras
    reader.ts              MAT v5 parser
    access.ts              navigation and conversion helpers
    spmDcm.ts              DCM struct -> SpmFitDetailed
    *.test.ts
oracle/
  pyproject.toml, README.md, uv.lock        target-oracle
  dcm_oracle/                               target-oracle
fixtures/target/                            target-oracle
```

### 3.1 `src/target/index.ts` (target-model)

```ts
import type { TargetApi, DcmTable, DelayModel, KnobSpec, Plant, RequiredDynamics, SpmFit, CTensor, Csd, SpectralModel } from "../contracts";
import type { TargetExtras, RequiredDynamicsEx, ReferencePlant } from "./model/types";
import type { SpmFitDetailed } from "./mat/types";

export interface Target extends TargetApi {
  requiredDynamics(table: DcmTable): RequiredDynamicsEx;
  referencePlant(table: DcmTable): ReferencePlant;
  loadSpmMat(bytes: Uint8Array): SpmFitDetailed;
  readonly extras: TargetExtras;
}
export const target: Target;

export type { TargetExtras, RequiredDynamicsEx, ReferencePlant, StateSpace, Stability, SpmDelayInfo, DelayGaps, MaskPreset } from "./model/types";
export type { MatValue, SpmFitDetailed, SpmExtras } from "./mat/types";
```

No class or function is exported besides `target`. Errors are recognised by `err.name` (`"TargetError"` or `"MatError"`) and `err.code`.

`loadSpmMat` in `index.ts` is `(bytes) => { const fit = loadSpmMatRaw(bytes); validateTable(fit.table); return fit; }` with `loadSpmMatRaw` imported from `./mat/index`.

### 3.2 `src/target/model/types.ts` (target-model)

```ts
export type MaskPreset = "H1" | "chain" | "hub" | "full";

/** RequiredDynamics plus the table's knob values, same order as `knobs`. */
export interface RequiredDynamicsEx extends RequiredDynamics { readonly knobValues: readonly number[]; }

export interface ReferencePlant extends Plant {
  transfer(freqs: ArrayLike<number>): CTensor;          // always present on the reference
  /** A copy of the table with the current knob values written into A. */
  currentTable(): DcmTable;
}

/** Real state space x' = A x + B u, y = C x. Matrices row-major. */
export interface StateSpace {
  readonly n: number; readonly inputs: number; readonly outputs: number;
  readonly A: Float64Array;   // n * n
  readonly B: Float64Array;   // n * inputs
  readonly C: Float64Array;   // outputs * n
  readonly stateLabels: readonly string[];   // "r1.ss.v", "r1.ss.i", ..., "lag:17"
}

export interface Stability {
  /** Largest real part of an eigenvalue [1/s]; null for "pure" (infinite-dimensional). */
  readonly maxRealEig: number | null;
  /** Frequency [Hz] and damping ratio of that eigenvalue. */
  readonly freqHz: number | null; readonly zeta: number | null;
  readonly stable: boolean | null;
}

export interface SpmDelayInfo { readonly outerIterations: number; readonly innerMax: number; readonly converged: boolean; readonly finite: boolean; readonly tol: number; }

/** Relative Frobenius errors of the transfer over `freqs`, |a - b| / |b|. */
export interface DelayGaps {
  readonly noneVsSpm: number; readonly spmFirstOrderVsSpm: number; readonly allDelayedVsSpm: number;
  readonly lagVsSpm: number; readonly pureVsSpm: number; readonly lagVsPure: number; readonly lagVsNone: number;
}

export interface TargetExtras {
  readonly DEFAULT_LEADFIELD_SCALE: 10;
  validateTable(table: DcmTable): void;                                  // throws TargetError "bad-table"
  parseTable(json: unknown): DcmTable;                                   // validate + deep copy; for JSON import
  maskPreset(regions: number, preset: MaskPreset): { forward: boolean[][]; backward: boolean[][] };
  knobValues(table: DcmTable): Float64Array;
  knobIndex(table: DcmTable, id: string): number;                        // -1 if absent
  withKnobs(table: DcmTable, values: ArrayLike<number>): DcmTable;
  perturbKnobs(table: DcmTable, opts: { seed: number; sd?: number }): DcmTable;   // knobs += N(0, sd), sd default 0.25
  withDelayModel(table: DcmTable, delayModel: DelayModel): DcmTable;
  syntheticLeadfield(modes: number, regions: number, scale?: number): number[][];  // scale default 10
  withLeadfield(table: DcmTable, L: number[][]): DcmTable;               // resizes c to L.length (copies c[0])
  stateSpace(table: DcmTable): StateSpace;                               // none: J0; lag: augmented; spm: Q J0; pure: throws
  stability(table: DcmTable): Stability;
  spmDelayInfo(table: DcmTable): SpmDelayInfo;                           // ignores table.delayModel
  delayGaps(table: DcmTable, freqs?: ArrayLike<number>): DelayGaps;      // default PAPER_FREQS_HZ
  noiseShare(table: DcmTable, freqs?: ArrayLike<number>): number;        // |noise part|_F / |CSD|_F
  spectra(table: DcmTable): SpectralModel;
  /** S = T diag(Gu) T^H + Gn + diag(Gs); T is [F, M, U]. The one CSD builder (units.ts item 6). */
  csdFromTransfer(transfer: CTensor, freqs: ArrayLike<number>, spectra: SpectralModel): Csd;
  /** SPM's prediction for a loaded fit: spm model, finite-difference slope, structured innovations and filter. */
  spmPredict(fit: SpmFit): Csd;
  readMat(bytes: Uint8Array): Record<string, MatValue>;
}
```

`types.ts` takes `MatValue` with `import type { MatValue } from "../mat/types"` (a type-only import of the other package's file; its shape is fixed in section 3.4).

Internal types in the same file:

```ts
export interface Rates {            // effective, after all log-scalings
  readonly n: number;               // regions
  readonly tau: Float64Array;       // [4]   seconds, ss sp ii dp
  readonly G: Float64Array;         // [n*10] row-major, 1/s, columns G1..G10
  readonly Aeff: readonly Float64Array[];   // [4] of [n*n] row-major [target][source]; 0 outside the mask; lateral factor applied
  readonly dS: number;              // sigmoid slope at rest
  readonly delayIntrinsic: Float64Array;    // [n] seconds
  readonly delayExtrinsic: Float64Array;    // [n*n] seconds, [target][source], diagonal unused
}
export interface Lin { readonly n: number; readonly inputs: number; readonly outputs: number; readonly J: Float64Array; readonly B: Float64Array; readonly C: Float64Array; }
export interface SpectralExtras { readonly d: number[][]; readonly f: [number, number]; readonly gridHz: readonly number[]; }
```

### 3.3 Function signatures (target-model; all in `src/target/model/`)

```ts
// errors.ts
export type TargetErrorCode = "bad-table" | "bad-frequency" | "unsupported-delay-model" | "readout-not-voltage" | "spm-delay-not-converged" | "spm-delay-not-finite";
export class TargetError extends Error { readonly code: TargetErrorCode; constructor(code: TargetErrorCode, message: string); }   // name = "TargetError"

// numerics.ts  (adapter; bind to foundation, see 4.12)
export function solveReal(A: Float64Array, n: number, B: Float64Array, m: number): Float64Array;              // X = A^-1 B, B is n*m
export function solveComplex(Are: Float64Array, Aim: Float64Array, n: number, Bre: Float64Array, Bim: Float64Array, m: number): { re: Float64Array; im: Float64Array };
export function eigReal(A: Float64Array, n: number): { re: Float64Array; im: Float64Array; vecRe: Float64Array; vecIm: Float64Array };  // eigenvalue k, eigenvector = column k of the n*n row-major vec arrays
export function normalRng(seed: number): () => number;

// presets.ts
export function maskPreset(regions: number, preset: MaskPreset): { forward: boolean[][]; backward: boolean[][] };

// table.ts
export function defaultTable(opts?: { regions?: number; preset?: MaskPreset; delayModel?: DelayModel }): DcmTable;
export function validateTable(table: DcmTable): void;
export function cloneTable(table: DcmTable): DcmTable;
export function parseTable(json: unknown): DcmTable;
export function withDelayModel(table: DcmTable, delayModel: DelayModel): DcmTable;
export function syntheticLeadfield(modes: number, regions: number, scale?: number): number[][];
export function withLeadfield(table: DcmTable, L: number[][]): DcmTable;

// knobs.ts
export interface KnobEntry { readonly cls: 0 | 1 | 2 | 3; readonly target: number; readonly source: number; }
export function knobEntries(table: DcmTable): KnobEntry[];
export function knobsOf(table: DcmTable): KnobSpec[];
export function knobValues(table: DcmTable): Float64Array;
export function knobIndex(table: DcmTable, id: string): number;
export function withKnobs(table: DcmTable, values: ArrayLike<number>): DcmTable;
export function perturbKnobs(table: DcmTable, opts: { seed: number; sd?: number }): DcmTable;

// rates.ts
export function rates(table: DcmTable, opts?: { slope?: "analytic" | "spm_diff" }): Rates;

// jacobian.ts
export function linearise(table: DcmTable, opts?: { slope?: "analytic" | "spm_diff" }): Lin;   // J0, B, C
export function stateIndex(n: number, region: number, k: number): number;                      // region + n*k, k = 0..7

// delayMatrix.ts
export function contractDelayMatrix(table: DcmTable): Float64Array;        // [8n*8n], seconds
export function spmDelayMatrix(table: DcmTable, J0: Float64Array): Float64Array;

// spmDelay.ts
export interface SpmDelayResult { readonly Jd: Float64Array; readonly Bd: Float64Array; readonly info: SpmDelayInfo; }
export function spmDelay(lin: Lin, D: Float64Array, order?: number): SpmDelayResult;   // order default 256; order 0 = first-order operator

// transfer.ts
export type Kernel = "none" | "lag" | "pure";
export function transferElementwise(lin: Lin, D: Float64Array, kernel: Kernel, freqs: ArrayLike<number>): CTensor;   // [F, M, U]
export function transferSpm(lin: Lin, Jd: Float64Array, Bd: Float64Array, freqs: ArrayLike<number>): CTensor;         // split route with conditioning
export function transferEigRaw(lin: Lin, Jd: Float64Array, Bd: Float64Array, freqs: ArrayLike<number>): CTensor;      // SPM's literal route, for unit tests only

// spectra.ts
export function spectralModel(table: DcmTable, extras?: SpectralExtras): SpectralModel;
export function csdFromTransfer(transfer: CTensor, freqs: ArrayLike<number>, spectra: SpectralModel): Csd;

// links.ts
export function requiredDynamics(table: DcmTable): RequiredDynamicsEx;

// statespace.ts
export function stateSpace(table: DcmTable, opts?: { allowUnconverged?: boolean }): StateSpace;
export function stability(table: DcmTable): Stability;
export function spmDelayInfo(table: DcmTable): SpmDelayInfo;
export function delayGaps(table: DcmTable, freqs?: ArrayLike<number>): DelayGaps;
export function noiseShare(table: DcmTable, freqs?: ArrayLike<number>): number;

// plant.ts
export function referencePlant(table: DcmTable): ReferencePlant;

// spmPredict.ts
export function spmPredict(fit: SpmFit & { extras?: SpectralExtras }): Csd;
```

### 3.4 Function signatures (target-matloader; all in `src/target/mat/`)

```ts
// types.ts
export type MatValue =
  | { readonly kind: "numeric"; readonly cls: string; readonly dims: readonly number[]; readonly re: Float64Array; readonly im?: Float64Array; readonly logical: boolean }   // column-major
  | { readonly kind: "sparse"; readonly dims: readonly [number, number]; readonly ir: Int32Array; readonly jc: Int32Array; readonly re: Float64Array; readonly im?: Float64Array; readonly logical: boolean }
  | { readonly kind: "char"; readonly dims: readonly number[]; readonly rows: readonly string[] }      // one string per row
  | { readonly kind: "cell"; readonly dims: readonly number[]; readonly items: readonly MatValue[] }   // column-major
  | { readonly kind: "struct"; readonly dims: readonly number[]; readonly fields: readonly string[]; readonly items: readonly Readonly<Record<string, MatValue>>[] }
  | { readonly kind: "opaque"; readonly cls: string };
export type MatErrorCode = "mat-not-v5" | "mat-v73" | "mat-v4" | "mat-big-endian" | "mat-corrupt" | "mat-compressed-unsupported" | "mat-no-dcm" | "spm-unsupported" | "spm-missing-field";
export class MatError extends Error { readonly code: MatErrorCode; constructor(code: MatErrorCode, message: string); }   // name = "MatError"
export interface SpmExtras {
  readonly d: number[][];              // [nd][region], structured-innovation coefficients (zeros if absent)
  readonly f: [number, number];        // filter coefficients (zeros if absent)
  readonly gridHz: readonly number[];  // DCM.xY.Hz
  readonly source: "Ep" | "pE";        // which parameter set the table was built from
  readonly spatial: "IMG" | "LFP";
  readonly warnings: readonly string[];
}
export interface SpmFitDetailed extends SpmFit { readonly extras: SpmExtras; }

// reader.ts
export function readMat(bytes: Uint8Array): Record<string, MatValue>;
// access.ts
export function field(v: MatValue, path: string): MatValue | undefined;          // "M.dipfit.type"; index 0 of struct arrays
export function cellItem(v: MatValue, i: number): MatValue;
export function toDense(v: MatValue, maxElements?: number): { dims: readonly number[]; re: Float64Array; im?: Float64Array };   // sparse -> dense, default limit 1e6
export function toMatrix(v: MatValue): number[][];                               // 2-D real, [row][col]
export function toText(v: MatValue): string;
// spmDcm.ts
export function dcmToFit(vars: Record<string, MatValue>): SpmFitDetailed;
// index.ts
export function loadSpmMat(bytes: Uint8Array): SpmFitDetailed;   // = dcmToFit(readMat(bytes))
export { readMat } from "./reader";
```

`SpmExtras` is structurally compatible with `SpectralExtras` (fields `d`, `f`, `gridHz`), so `spmPredict` takes a loaded fit without a shared type file.

---

## 4. Algorithms and formulas

### 4.1 Fixed values (constants.ts)

| Symbol | Value | Source |
|---|---|---|
| `E[c]`, c = 0..3 | 200, 100, 200, 100 1/s | `spm_fx_cmc.m:46` |
| `G1..G10` | 800, 800, 1600, 800, 800, 400, 800, 800, 400, 200 1/s | `spm_fx_cmc.m:47` |
| `tau0` for ss, sp, ii, dp | 0.002, 0.002, 0.016, 0.028 s | `spm_fx_cmc.m:48`, `:113` |
| sigmoid `R` | `2/3 * exp(S)`, bias 0 | `spm_fx_cmc.m:89-93` |
| endogenous input scale | 512 | `spm_fx_cmc.m:101` (set by `spm_dcm_csd.m:140`) |
| delays | 1 ms intrinsic, 8 ms extrinsic | `spm_dcm_delay.m:58-64` |
| lateral threshold, factor | `exp(-8)`, `1/(1+4)` | `spm_fx_cmc.m:78-81` |
| delay series order | 256; averaging constant 1/4; tolerance 1e-6 | `spm_dcm_delay.m:35`, `:136`, `:137` |
| regulariser of the final inverse | `exp(-16)` | `spm_dcm_delay.m:175`, `spm_inv.m:29` |
| noise amplitude offset | `exp(. - 2)` | `spm_csd_mtf_gu.m:72`, `:77` |
| prior variance of A | 1/16 | `spm_cmc_priors.m:81` |

Note: the comment block `spm_fx_cmc.m:125-134` lists `G(:,3)` as 4; the code (`:47`) uses 8. The code is followed.

### 4.2 Index conventions

- Regions `r = 0..N-1`. Population kinds `k = 0..3` = ss, sp, ii, dp.
- **Population index** (in `RequiredDynamics`, in the oracle's population form): `p = 4 r + k` (region-major). `Population.id = "r" + (r+1) + "." + kind`, for example `r4.sp`.
- **SPM state index** (first-order form): state `j = 0..7` = ss V, ss I, sp V, sp I, ii V, ii I, dp V, dp I (`spm_fx_cmc.m:7-14`); global index `r + N j` (`spm_vec` of an N x 8 array is column-major). Voltage of population `(r, k)`: `r + N(2k)`; its current: `r + N(2k+1)`.
- Tensors that cross a boundary are row-major `CTensor`. Transfer `[F, M, U]`, `U = N`. CSD `[F, M, M]`.

### 4.3 Effective parameters (rates.ts)

```
tau[k]      = tau0[k] * exp(T[k])                                   spm_fx_cmc.m:147-149
G[r][j]     = G0[j], then for i = 0..3:  G[r][col[i]] *= exp(table.G[r][i]),  col = [G7, G2, G3, G4]
                                                                    spm_fx_cmc.m:150-153  (j = [7 2 3 4 ...], 1-based)
dS          = R/4 = exp(S)/6                       (analytic)       derivative of spm_fx_cmc.m:92-93 at x = 0
            = (1/(1 + exp(-R*dx)) - 0.5)/dx, dx = exp(-8)   (slope "spm_diff", only for spmPredict)   spm_diff.m:39, :171
a_c[t][s]   = mask_c[t][s] ? exp(A[c][t][s]) * E[c] : 0             spm_fx_cmc.m:68-71; mask_c = forward for c = 0,1; backward for c = 2,3
lat_c[t][s] = a_c[t][s] > exp(-8) && a_c[s][t] > exp(-8)            spm_fx_cmc.m:79
Aeff_c[t][s]= a_c[t][s] / (1 + 4*lat_c[t][s])                       spm_fx_cmc.m:80
delayIntrinsic[r]    = 0.001 * exp(D[r][r])                         spm_dcm_delay.m:68-72
delayExtrinsic[t][s] = 0.008 * exp(D[t][s]),  t != s
```

`table.T` has 4 entries shared by all regions (`spm_cmc_priors.m:121` makes `P.T` 1 x 4).

### 4.4 Linearisation J0, B, C (jacobian.ts) — port of `spm_fx_cmc.m:170-197`

All entries zero except the following. Write `v(r,k) = r + N(2k)`, `i(r,k) = v(r,k) + N`, and `SS, SP, II, DP = 0,1,2,3`.

For every region `t` and kind `k`:
```
J0[v(t,k)][i(t,k)]  = 1                              spm_fx_cmc.m:194-197
J0[i(t,k)][i(t,k)]  = -2/tau[k]                      :172, :178, :184, :190
J0[i(t,k)][v(t,k)] += -1/tau[k]^2
```
Intrinsic terms, region `t` (each `+=`):
```
row i(t,SS):  col v(t,SS): -G1*dS/tau[SS]   col v(t,II): -G3*dS/tau[SS]   col v(t,SP): -G2*dS/tau[SS]      :171
row i(t,SP):  col v(t,SS): +G8*dS/tau[SP]   col v(t,SP): -G7*dS/tau[SP]                                    :177
row i(t,II):  col v(t,SS): +G5*dS/tau[II]   col v(t,DP): +G6*dS/tau[II]   col v(t,II): -G4*dS/tau[II]      :183
row i(t,DP):  col v(t,DP): -G10*dS/tau[DP]  col v(t,II): -G9*dS/tau[DP]                                    :189
```
Extrinsic terms, for every `(t, s)`:
```
J0[i(t,SS)][v(s,SP)] += +Aeff_0[t][s]*dS/tau[SS]     :170   (A{1}, forward sp -> ss)
J0[i(t,DP)][v(s,SP)] += +Aeff_1[t][s]*dS/tau[DP]     :188   (A{2}, forward sp -> dp)
J0[i(t,SP)][v(s,DP)] += -Aeff_2[t][s]*dS/tau[SP]     :176   (A{3}, backward dp -> sp)
J0[i(t,II)][v(s,DP)] += -Aeff_3[t][s]*dS/tau[II]     :182   (A{4}, backward dp -> ii)
```
Input and output:
```
B[i(t,SS)][t] = 512/tau[SS]                          :101, :170-172
C[m][r + N j] = L[m][r] * table.J[r][j],  j = 0..7   spm_lx_erp.m:33 (kron(P.J, L)), spm_gx_erp.m:28
```
`G` here means the effective `G[t][.]` of region `t`.

### 4.5 Required dynamics (links.ts)

`populations[p]`, `p = 4r + k`: `{ id, region: r, kind, tau: tau[k] }`.

`links`, in this exact order:
1. For `r = 0..N-1`, ten intrinsic links (target kind <- source kind, `rate0`, `kind`):
   ```
   ss<-ss  -G1*dS  self        ss<-ii  -G3*dS  intrinsic    ss<-sp  -G2*dS  intrinsic
   sp<-ss  +G8*dS  intrinsic   sp<-sp  -G7*dS  self
   ii<-ss  +G5*dS  intrinsic   ii<-dp  +G6*dS  intrinsic    ii<-ii  -G4*dS  self
   dp<-dp  -G10*dS self        dp<-ii  -G9*dS  intrinsic
   ```
   `delay = 0` for `self`, `delayIntrinsic[r]` for `intrinsic`. No knob.
2. Extrinsic links: for `c = 0..3`, for `s = 0..N-1`, for `t = 0..N-1`, if `mask_c[t][s]`:
   ```
   c = 0: target ss of t, source sp of s, sign +     c = 1: target dp of t, source sp of s, sign +
   c = 2: target sp of t, source dp of s, sign -     c = 3: target ii of t, source dp of s, sign -
   rate0 = sign * E[c] * dS / (1 + 4*lat_c[t][s]),   delay = delayExtrinsic[t][s],   kind = "extrinsic",   knob = position in knobsOf(table)
   ```
   `rate0` does **not** contain `exp(A)`: the contract says `rate = rate0 * exp(knob value)`.

For the default table: 52 links = 16 self + 24 intrinsic + 12 extrinsic; `rate0` of region 1's ten intrinsic links is -133.33, -266.67, -133.33, +133.33, -133.33, +133.33, +66.667, -133.33, -33.333, -66.667; extrinsic `rate0` is +33.333 (c = 0), +16.667 (c = 1), -33.333 (c = 2), -16.667 (c = 3).

`drives`: `{ region: r, target: 4r, gain: 512 }` for each region.
`readout`: for each region `r` and `k = 0..3` with `table.J[r][2k] != 0`: `{ region: r, population: 4r + k, weight: table.J[r][2k] }`. If any `table.J[r][2k+1] != 0` (a current weight), throw `TargetError("readout-not-voltage")`.
`leadfield`: copy of `table.L`. `knobs`: `knobsOf(table)`. `knobValues`: `knobValues(table)`. `delayModel`: the table's; `"spm"` throws `TargetError("unsupported-delay-model")`.
`spectra`: `spectralModel(table)`.

Check on the contract equation: with `x_p = v_p`, population `p` obeys `v'' + (2/tau) v' + v/tau^2 = (1/tau)[sum rate * Delay{v_src} + 512 u]`. Self links sit on the right-hand side with `Delay = identity`.

### 4.6 Delay matrices (delayMatrix.ts)

`contractDelayMatrix`: section 2, D1. Size 8N x 8N, zero except rows `i(t,p)`, columns `v(s,q)` with `(t,p) != (s,q)`.

`spmDelayMatrix` (`spm_dcm_delay.m:68-81`, `:112-117`), for global indices `a = (t, j)`, `b = (s, j')`:
```
D[a][b] = 0.008*exp(D[t][s])          if t != s          (kron(ones(8,8), De), De has a zero diagonal)
        = 0.001*exp(D[t][t])          if t == s, j != j' (kron(ones(8,8) - eye(8), Di))
        = 0                           if t == s, j == j'
then D[a][b] = 0 wherever J0[a][b] === 1                 (M.nodelay = 1)
```

### 4.7 Transfer

`s = i 2 pi f`. Frequencies must be finite and > 0, else `TargetError("bad-frequency")`.

**Elementwise route (none, lag, pure, and the diagnostic `allDelayed`).** For each frequency build the complex matrix `M = sI - J0 o H`, `H[a][b] = h(s, D[a][b])`:
```
none: h = 1          lag: h = 1/(1 + s d)          pure: h = exp(-s d) = cos(2 pi f d) - i sin(2 pi f d)
```
and solve `M X = B`; `T(f) = C X`. `allDelayed` is `pure` with `spmDelayMatrix` instead of `contractDelayMatrix`.

**SPM route** (`spm_dcm_mtf.m:88-132`). Given `Jd`, `Bd` (section 4.8):
```
T_plain(f) = C (sI - Jd)^-1 Bd                                  direct complex solve
[lambda_k, v_k] = eig(Jd)                                       spm_dcm_mtf.m:91
W = V^-1 Bd  (complex solve; rows w_k)                          :124 uses pinv(V); equal when V is invertible
e_k = exp(Re lambda_k)                     if max(freqs) > 1    :101-102   (conditioned pole s_k = lambda_k - e_k)
e_k = max(0, Re lambda_k + 1/32)           otherwise            :104       (s_k = i Im lambda_k + min(Re lambda_k, -1/32))
a_k = s - lambda_k
factor_k = -e_k / ((a_k + e_k) * a_k)      if e_k is finite
         = -1 / a_k                        if e_k is +Infinity
T(f) = T_plain(f) + sum_k (C v_k) factor_k (w_k)                :131-132 rearranged
```
Identity used: `1/(a + e) = 1/a - e/((a + e) a)`. The product form must be used as written (not a difference of two reciprocals), so that a tiny `e_k` gives a tiny term whatever the conditioning of `V`. Verified against the literal eigen route to 6.7e-12 on a table that is unstable under `spm` (largest real part +0.61), on both branches.
The branch depends on the largest requested frequency, as in SPM.

`transferEigRaw` is the literal route `sum_k (C v_k)(pinv-or-solve row k of Bd)/(s - s_k)`; it exists so a unit test can show the two agree to 1e-7 on the default table.

### 4.8 Port of `spm_dcm_delay` (spmDelay.ts)

Input `J = J0`, `B`, `D = spmDelayMatrix`. `o` is the elementwise product, `normInf` is the largest absolute row sum.

```
if order == 0:                                        spm_dcm_delay.m:127-130
    Q1 = (I + D o J)^-1 ;  Jd = Q1 J ;  Bd = Q1 B ;  info = {0, 0, converged: true}
    return
Dm  = -D                                              :134
QJ  = solve(I - Dm o J, J)                            :135
TOL = normInf(QJ) * 1e-6                              :137
Dn[k] = (Dm elementwise to the power k+1) o J         :138-143      k = 0..255  (may be built lazily)
converged = false
for i = 0..255:                                       :149
    QJn = I ;  Q = J                                  :151-152
    for k = 0..255:                                   :153
        QJn = (QJn * QJ) / (k + 1)                    :157   matrix product
        dQ  = Dn[k] * QJn                             :158   matrix product
        replace NaN entries of dQ by 0                :159
        Q   = Q + dQ                                  :160
        if normInf(dQ) < TOL: break                   :164
    QJ = 0.75*QJ + 0.25*Q                             :170
    if normInf(QJ - Q) < TOL: converged = true; break :172
X  = solve(J + exp(-16) I, [J | B])                   :175, spm_inv.m:29
Jd = Q X_J ;  Bd = Q X_B                              spm_dcm_mtf.m:88-89
info = { outerIterations: i + 1, innerMax: largest k + 1 seen, converged, finite: every entry of Jd and Bd finite, tol: TOL }
```
The matrix that is returned is the last series sum `Q`, not the averaged `QJ` (`:175` uses `Q`). The update of `QJ` comes before the convergence test.

Measured behaviour to design around:
- Default table: 60 outer iterations, 22 terms. 8-region tables: up to about 145 outer iterations. Cost for 8 regions in JavaScript: about 1e9 multiply-adds, 1 to 2 s. Cache the result per knob vector inside the plant.
- A relative perturbation of 1e-15 on `J` moves the result by at most 1e-14 (30 random tables): the loop does not amplify rounding, so two implementations agree far inside 1e-8 as long as they do the same operations in the same order.
- `Dn[k]` has the sparsity of `J`; exploit it (the product `Dn[k] * QJn` then costs `nnz(J) * n`).
- It can fail: all knobs +1.5 gives 256 outer iterations and a meaningless operator; `S = +1.4` gives 256 iterations with a plausible result. `converged = false` in both.

### 4.9 Augmented state space for `lag` (statespace.ts)

States: the 8N SPM states, then one lag state `z_q` per link with `kind != "self"`, in the order of section 4.5. With `row = i(target)`, `col = v(source)`, `g = rate/tau[target kind]`, `rate = rate0 * exp(knob)`:
```
start from J0 ;  for each delayed link q:   A[row][col] -= g      (remove the instant coupling)
                                            A[row][8N + q] += g
                                            A[8N + q][col]  = 1/delay
                                            A[8N + q][8N + q] = -1/delay
B and C are padded with zeros.
```
`stateSpace`: `none` -> `(J0, B, C)`; `lag` -> the above; `spm` -> `(Jd, Bd, C)` (throws if not converged unless `allowUnconverged`); `pure` -> throws `unsupported-delay-model`.
`stability`: eigenvalues of that `A`; `maxRealEig` = largest real part; `freqHz = |Im|/(2 pi)` and `zeta = -Re/|lambda|` of that eigenvalue; `stable = maxRealEig < 0`. For `pure` every field is `null`.

### 4.10 Spectra and CSD (spectra.ts)

```
Gu(f, r) = exp(a[r][0]) * f^(-exp(a[r][1]))                      spm_csd_mtf_gu.m:46
Gn(f)    = exp(b[0] - 2) * f^(-exp(b[1]))                        spm_csd_mtf_gu.m:72
Gs(f, m) = exp(c[m][0] - 2) * f^(-exp(c[0][1]))                  spm_csd_mtf_gu.m:77
S(f)[i][j] = sum_r T[i][r] Gu(f, r) conj(T[j][r]) + Gn(f) + (i == j ? Gs(f, i) : 0)      spm_csd_mtf.m:107, :129, :137
```
**SPM uses the exponent of channel 1 for every channel** (`P.c(2,1)` in `spm_csd_mtf_gu.m:77`): only `c[0][1]` is read; `c[m][1]` for `m > 0` is ignored. This is followed.

With `SpectralExtras` (only through `spmPredict`, or through `referencePlant` if contract change CR3 is accepted):
```
i(f)  = (f - gridHz[0]) / (gridHz[1] - gridHz[0])       bin position, nf = gridHz.length
Mu(f, r) = exp( sum_{k=1..nd} sqrt(2/nf) * cos(pi (2 i + 1) k / (2 nf)) * d[k-1][r] )    spm_csd_mtf_gu.m:56-57, spm_dctmtx.m:122
Gu  -> Gu * Mu                                                                           spm_csd_mtf_gu.m:66
phi(f) = exp( f[0] + f[1] * (i + 1) / nf )                                               spm_csd_mtf.m:164-167
Gu, Gn, Gs -> each times phi(f)                          (SPM multiplies the whole CSD)
```
At prior values (`d = 0`, `f = 0`) both factors are 1.

`csdFromTransfer` evaluates the last line of the first block and returns `{ freqs: Float64Array copy, data }`. Each slice must come out Hermitian to rounding; do not symmetrise.

### 4.11 Table, defaults, presets, knobs, lead field

`defaultTable(opts)`: `regions` default 4 (RangeError outside 2..8), `preset` default `"H1"`, `delayModel` default `"lag"`.
```
mask = maskPreset(N, preset)
A[c][t][s] = mask_c[t][s] ? 0 : -32            spm_cmc_priors.m:80
G = zeros N x 4 ; T = zeros 4 ; S = 0 ; D = zeros N x N      spm_cmc_priors.m:121-124
a = N x [0, 0] ; b = [0, 0] ; c = N x [0, 0]                 spm_ssr_priors.m:47-49
J = N x [0,0,1,0,0,0,0,0]                                    spm_L_priors.m:112
L = 10 * identity(N)
regions = (N == 4 && preset == "H1") ? ["Occipital", "Auditory/insula", "Medial temporal", "Precuneus/PCC"] : ["R1", ..., "RN"]
```
Every call returns fresh arrays.

`validateTable` (throws `TargetError("bad-table")` naming the field): `N = regions.length >= 1`; masks N x N booleans with a false diagonal; `A` has 4 matrices N x N; `G` N x 4; `T` 4; `S` number; `D` N x N; `a` N x 2; `b` 2; `L` M x N with `M >= 1`; `c` M x 2; `J` N x 8; every number finite; `delayModel` one of the four. The maths works for any `N >= 1`; only `defaultTable` is limited to 2..8.

`knobEntries`: section 2, D6. `knobsOf`: `{ id, label: "A{2} 4→3 forward sp→dp", priorMean: 0, priorVar: 1/16, min: -2, max: 2 }`; class labels: `A{1}` forward sp→ss, `A{2}` forward sp→dp, `A{3}` backward dp→sp, `A{4}` backward dp→ii.

`syntheticLeadfield(M, N, scale = 10)` (requires `M > N`): `L[m][r] = scale * sqrt(2/M) * cos(pi (2m + 1)(r + 1) / (2M))`, `m = 0..M-1`, `r = 0..N-1`. Columns are orthonormal and sum to zero (checked to 7e-16).

`perturbKnobs`: `values[i] = knobValues[i] + sd * z_i` with `z_i` from `normalRng(seed)` in knob order.

### 4.12 Numerics adapter (numerics.ts)

Target needs four things from Foundation. The implementer binds them when Foundation has passed its gate:

| Need | Size | If Foundation lacks it |
|---|---|---|
| real solve with several right-hand sides | up to 64 | LU with partial pivoting in the adapter |
| complex solve with several right-hand sides | up to 64 (elementwise route), 64 (V) | complex LU with partial pivoting in the adapter (about 40 lines) |
| eigenvalues **and right eigenvectors** of a real non-symmetric matrix | up to 64 (state space: up to 336 for eigenvalues only) | take eigenvalues from Foundation and get each eigenvector by two steps of inverse iteration with the complex LU, shift `lambda_k (1 + 1e-10) + 1e-12` |
| seeded standard-normal generator | | mulberry32 plus Box-Muller in the adapter |

Any fallback written in the adapter must be reported by the implementer; it is a gap in Foundation, not a design choice.

### 4.13 Reference plant (plant.ts)

```
name     = "reference(" + delayModel + ")"
knobs    = knobsOf(table) ;  outputs = table.L.length
state    = deep copy of the table (later changes to the caller's object have no effect) + current knob vector
getKnobs = copy of the current vector ;  setKnobs(v): length must match, values finite; no clamping
transfer(freqs):  none | lag | pure -> transferElementwise(linearise(current), contractDelayMatrix, kernel, freqs)
                  spm -> spmDelay (cached per knob vector); throw if !converged or !finite; transferSpm
csd(freqs)    = Promise.resolve(csdFromTransfer(transfer(freqs), freqs, spectralModel(current)))
currentTable  = withKnobs(table, current)
```
`linearise` and the delay matrices are cached per knob vector too. Performance target: `lag`, 4 regions, 42 bins, under 20 ms.

### 4.14 Diagnostics (statespace.ts)

`delayGaps(table, freqs = PAPER_FREQS_HZ)`: with `rel(a, b) = |a - b|_F / |b|_F` over the whole `[F, M, U]` tensor,
```
T_none, T_lag, T_pure  : elementwise route with contractDelayMatrix
T_all                  : elementwise route, kernel pure, spmDelayMatrix
T_spm                  : spmDelay(order 256) + transferSpm
T_spm1                 : spmDelay(order 0)   + transferSpm
noneVsSpm = rel(T_none, T_spm) ; spmFirstOrderVsSpm = rel(T_spm1, T_spm) ; allDelayedVsSpm = rel(T_all, T_spm)
lagVsSpm = rel(T_lag, T_spm) ; pureVsSpm = rel(T_pure, T_spm) ; lagVsPure = rel(T_lag, T_pure) ; lagVsNone = rel(T_lag, T_none)
```
These ratios do not depend on the lead-field scale.

`noiseShare`: `|S - T diag(Gu) T^H|_F / |S|_F` for the table's own delay model.

`spmPredict(fit)`: `table = fit.table`; `lin = linearise(table, { slope: "spm_diff" })`; `spmDelay` (unconverged allowed, non-finite throws); `transferSpm` on `fit.extras?.gridHz ?? fit.observed?.freqs ?? PAPER_FREQS_HZ`; `csdFromTransfer` with `spectralModel(table, fit.extras)`.

### 4.15 MAT v5 reader (mat/reader.ts)

Format (MathWorks "MAT-File Format", Level 5):
- Header, 128 bytes: text in bytes 0..115; version `u16` at 124 (`0x0100`); endian indicator at 126, the two bytes `"IM"` mean little-endian.
  - Text starts with `MATLAB 7.3 MAT-file` (or bytes 512..519 are `\x89HDF\r\n\x1a\n`) -> `MatError("mat-v73")`, message: `MAT v7.3 (HDF5) files are not supported. In MATLAB: load the file and save it again with save(name, 'DCM', '-v7') or '-v6'.`
  - Text does not start with `MATLAB 5.0 MAT-file` -> `mat-v4` if the first four bytes read as a small integer `< 5000` with zero high bytes, otherwise `mat-not-v5`.
  - Indicator `"MI"` -> `mat-big-endian`.
- Data element: tag `[type u32][bytes u32]`. **Small element**: if the upper 16 bits of the first word are non-zero, `bytes` = upper 16 bits, `type` = lower 16 bits, and the data are the next 4 bytes. Otherwise data follow the 8-byte tag and are padded to a multiple of 8 (a compressed element is not padded).
- Types: 1 int8, 2 uint8, 3 int16, 4 uint16, 5 int32, 6 uint32, 7 single, 9 double, 12 int64, 13 uint64, 14 matrix, 15 compressed, 16 utf8, 17 utf16, 18 utf32.
- `miCOMPRESSED`: zlib stream; inflate with `unzlibSync` from `fflate`; the result is one complete element (normally `miMATRIX`).
- `miMATRIX` sub-elements: array flags (`uint32 x 2`: class = low byte of word 0; bit `0x0800` complex, `0x0200` logical; word 1 = `nzmax` for sparse), dimensions (`int32`), name (`int8`), then by class:
  - numeric (6 double, 7 single, 8..15 integers) and char (4): real part, then imaginary part if complex. **The stored type may be narrower than the class** (MATLAB stores a double array of small integers as `uint8`): convert by the stored type, report by the class.
  - sparse (5): `ir` (`int32`), `jc` (`int32`, columns + 1), real part, imaginary part if complex.
  - cell (1): one `miMATRIX` per cell, column-major.
  - struct (2): field-name length (`int32`), field names (`int8`, zero-padded), then for each element, for each field, one `miMATRIX`.
  - object (3): class name (`int8`), then as struct. Function handle (16) and opaque (17): return `{ kind: "opaque" }` and skip by the element's byte count.
  - A `miMATRIX` of zero bytes is an empty numeric array with dims `[0, 0]`.
- Any read past the end of the buffer, an unknown type, or a byte count that does not fit -> `MatError("mat-corrupt")` with the offset.
- 64-bit integers are converted to `number`.

### 4.16 DCM struct to `SpmFitDetailed` (mat/spmDcm.ts)

Fields are those that `spm_dcm_csd.m` fills (`:63-65`, `:127-140`, `:148`, `:161-169`, `:234-241`).

1. Find the variable `DCM` (else the only struct variable with a field `M`; else `mat-no-dcm`, listing the variable names).
2. `DCM.options.model` must be `CMC` (case-insensitive) else `spm-unsupported`. `DCM.options.spatial` (or `DCM.M.dipfit.type`) must be `IMG` or `LFP`; `ECD` -> `spm-unsupported` ("needs the head model").
3. `DCM.xU.X`, if present, must be empty or all zero, else `spm-unsupported` ("trial-specific effects"). `DCM.M.pF` with any of `E`, `G`, `T`, `R` -> `spm-unsupported`; `M.pF.D = [di, de]` is folded into the table as `D[r][r] += ln(di/1)`, `D[t][s] += ln(de/8)`. `DCM.M.nodelay` present and not 1 -> `spm-unsupported`.
4. `P = DCM.Ep` if present, else `DCM.M.pE` (`extras.source` says which). All numeric fields may be sparse (`spm_cmc_priors.m:121-123` creates them sparse and `spm_unvec` keeps the class): use `toDense`.
5. `N = size(DCM.A{1}, 1)`. `mask.forward = DCM.A{1} != 0`, `mask.backward = DCM.A{2} != 0` (`spm_cmc_priors.m:63-66`); diagonals forced false.
6. `A[c] = P.A{c+1}` (N x N); entries outside the mask set to -32.
7. `G = P.G` padded with zero columns to 4; more than 4 columns with a non-zero extra column -> `spm-unsupported`. `T`: `P.T` 1 x 4 (or N x 4 with equal rows; unequal rows -> `spm-unsupported`), padded to 4. `S = P.S` (one element). `D = P.D`.
8. `a[r] = [P.a(1,r), P.a(2,r)]` (a single column is repeated, `spm_csd_mtf_gu.m:49`). `b = [P.b(1), P.b(2)]`.
9. `J`: numeric 1 x 8 -> repeated per region; cell -> one row per region (each must have 8 entries).
10. Lead field, channels x N: `IMG`: column `r` = `DCM.M.dipfit.G{r} * P.L(:, r)` (`spm_erp_L.m:95`). `LFP`: `diag(P.L)` (`spm_erp_L.m:112`); a field `dipfit.common_source` -> `spm-unsupported`. Then, if `DCM.M.U` exists, `L = U' * L` (`spm_gx_erp.m:23`). `M = L.length`.
11. `c[m] = [P.c(1, m) or P.c(1, 1) if there are fewer columns, P.c(2, 1)]` for `m = 0..M-1` (`spm_csd_mtf.m:129-131`, `spm_ssr_priors.m:42-49`).
12. `extras.d = P.d` as `[nd][N]` (single column repeated; absent -> `[]`); `extras.f = [P.f(1), P.f(2)]` (absent -> `[0, 0]`); `extras.gridHz = DCM.xY.Hz`.
13. `observed`: `DCM.xY.y{1}`, a complex `nf x M x M` array, **column-major in the file**: `data[f, i, j] = file[f + nf*(i + M*j)]`; `freqs = DCM.xY.Hz`. `fitted`: `DCM.Hc{1}` the same way. `freeEnergy = DCM.F`. Missing ones stay `undefined`.
14. `regions = DCM.Sname` (cell of strings) or `R1..RN`. `delayModel = "spm"`.
15. A required field that is missing -> `spm-missing-field` naming its path.

### 4.17 Oracle formulation (target-oracle; do not copy into TypeScript)

- `cmc.py`: `rates(table)` as section 4.3; `links(table)` as section 4.5 (same order), but with `rate = rate0 * exp(A)` evaluated.
- Base Jacobian: assembled **from the link list** (`J[i(target)][v(source)] += rate/tau`), plus the three structural entries per population. This differs from the TypeScript row-by-row port.
- `none`, `lag`, `pure`, `allDelayed`: second-order population form, size 4N:
  ```
  Z[p][p]   = s^2 + 2 s/tau_p + rho_p(s)/tau_p^2          rho = 1, except allDelayed: rho = exp(-s * delayIntrinsic[region of p])
  Z[t][src] -= (rate/tau_t) * h(s, delay)                  self links: h = 1, except allDelayed: h = exp(-s * delayIntrinsic)
  b[4r][r]  = 512/tau_ss
  T(f) = L * W * Z^-1 * b,   W[r][4r + k] = table.J[r][2k]
  ```
  A table with a non-zero current weight in `J` is not generated by the oracle.
- `spm`, `spm1`: sections 4.6 to 4.8, numpy `linalg`.
- The `base` block of a case file (`J`, `B`, `C`) and every state-space matrix are written in the SPM state order of section 4.2, with `C` as in section 4.4.
- Self-checks (`selfcheck.py`), all must pass before fixtures are written: the augmented `lag` state space reproduces the population form to 1e-12; the first-order elementwise form reproduces it to 1e-12; the split SPM route equals the literal eigen route to 1e-8 on the default table; the T2 numbers; and, if `oracle/spike/spike.py` can be imported, `jacobian` and `transfer_true_delay` of the spike are reproduced to 1e-12 on the default table (import with `PYTHONDONTWRITEBYTECODE=1`: `oracle/spike/__pycache__` is tracked in git and an import rewrites it).

### 4.18 Fixtures (target-oracle)

```
fixtures/target/
  README.md                     how to regenerate; never edit by hand
  golden/manifest.json
  golden/case-000-default-h1-4.json ... case-034-*.json
  mat/synthetic_dcm_v6.mat      scipy.io.savemat(format="5", do_compression=False)
  mat/synthetic_dcm_v7.mat      same content, do_compression=True
  mat/synthetic_dcm.expected.json
  mat/narrowed.mat              hand-packed with struct.pack, no scipy
  mat/narrowed.expected.json
  mat/v73_header.bin            528 bytes: a v7.3 text header and the HDF5 signature at 512
  spm/README.md                 drop real SPM25 DCM .mat files here
  spm/.gitignore                "*.mat"
```

**Tensor encoding**: `{ "shape": [..], "re": [..], "im": [..] }`, row-major; `im` omitted for real tensors. Floats are written with Python's `repr` (shortest round-trip). JSON is written with `separators=(",", ":")`, keys in insertion order, a trailing newline.

**Case file**:
```json
{
  "schemaVersion": 1,
  "id": "case-011", "description": "random, 5 regions, hub, 8 modes", "seed": 20261228,
  "table": { "regions": [], "mask": {"forward": [], "backward": []}, "A": [], "G": [], "T": [], "S": 0, "D": [], "a": [], "b": [], "c": [], "J": [], "L": [], "delayModel": "lag" },
  "knobIds": [], "knobValues": [],
  "freqs": [],
  "populations": [{"id": "r1.ss", "region": 0, "kind": "ss", "tau": 0.002}],
  "links": [{"target": 0, "source": 0, "rate0": -133.33333333333334, "delay": 0, "kind": "self"}, {"target": 12, "source": 1, "rate0": 33.333333333333336, "delay": 0.008, "kind": "extrinsic", "knob": 0}],
  "base": { "n": 32, "J": {}, "B": {}, "C": {} },
  "spectra": { "Gu": {"shape": ["F", "N"]}, "Gn": {"shape": ["F"]}, "Gs": {"shape": ["F", "M"]} },
  "models": {
    "none": { "transfer": {}, "csd": {}, "maxRealEig": -32.6 },
    "lag":  { "transfer": {}, "csd": {}, "maxRealEig": -31.6, "stateSpace": { "n": 68, "A": {}, "B": {}, "C": {} } },
    "pure": { "transfer": {}, "csd": {} },
    "spm":  { "transfer": {}, "csd": {}, "maxRealEig": -30.6, "delayedJ": {}, "delayedB": {},
              "rm": { "outerIterations": 60, "innerMax": 22, "converged": true }, "condV": 9.5e5, "conditioningEffect": 1.1e-16 }
  }
}
```
`table.delayModel` in the file is a placeholder; the test sets it per model. `lag.stateSpace` is written only when its size is at most 110. `links[].rate0` excludes `exp(A)` (section 4.5).

**Case list** (35 cases):

| Id | Table | Frequencies |
|---|---|---|
| 000 | default (4 regions, H1, `L = 10 I`) | 4..45 (42) |
| 001 | default with `syntheticLeadfield(8, 4)` and 8 entries in `c` | 42 |
| 002 | default with `A[1][2][3] = 0.338` (A{2} 4->3) | 42 |
| 003..007 | defaults of chain 3, hub 5, full 2, H1 8, full 8 | grid9 |
| 008 | default with `S = 1.6` (unstable under `spm`: +0.61 1/s; conditioning changes the transfer by 1.3e-2) | grid9 |
| 009 | default with `S = 1.8` (conditioning changes it by 0.9) | grid9 |
| 010 | as 008 | 0.25, 0.5, 1.0 (the other conditioning branch) |
| 011..034 | 24 random tables | grid9 |

`grid9 = [4, 7.5, 10, 13, 18, 22, 30, 38.5, 45]`.

**Random table `i` (0..23)**: `rng = numpy.random.default_rng(20261217 + i)`; `N = 2 + (i mod 7)`; preset = `["H1","chain","hub","full"][i mod 4]`; then, in this order: knobs `~ N(0, 0.25)` in knob order; `G ~ N(0, 0.15)` (N x 4); `T ~ N(0, 0.10)` (4); `S ~ N(0, 0.10)`; `D ~ N(0, 0.10)` (N x N); `a ~ N(0, 0.2)` (N x 2); `b ~ N(0, 0.2)` (2); `M = [N, N + 2, 8][i mod 3]` (if `M < N` use `N`); `c ~ N(0, 0.2)` (M x 2); `L ~ N(0, 5)` (M x N); `J[r] = [N(0,0.2), 0, 1, 0, 0, 0, N(0,0.2), 0]`.
Acceptance rule for a random table (resample with seed `+1000` until it holds; record the retries in the manifest): the Robbins-Monro loop converged; largest real eigenvalue below -5 1/s under `none`, `lag` and `spm`; `condV * 2.2e-16 * conditioningEffect < 1e-10`. In a trial of 30 such tables none was rejected.

**Manifest**:
```json
{ "schemaVersion": 1, "oracleVersion": "1.0.0", "generated": "2026-12-..", "numpy": "2.x", "python": "3.x",
  "spmSource": { "repo": "https://github.com/spm/spm", "commit": "8ea577ddb2e635f05a03521953cd34da3339da61" },
  "cases": [ { "id": "case-000", "file": "case-000-default-h1-4.json", "sha256": "..", "regions": 4, "modes": 4, "preset": "H1", "random": false } ],
  "spikeReproduction": { "maxRealEigSpm": -30.599, "gapNoneVsSpm": 0.28863, "gapSpmFirstOrderVsSpm": 0.18791, "gapAllDelayedVsSpm": 0.17385 },
  "contractGaps": { "lagVsSpm": 0.37891, "pureVsSpm": 0.37238, "lagVsPure": 0.021014, "lagVsNone": 0.19601 },
  "defaultTable": { "maxRealEig": { "none": -32.5969, "lag": -31.6043, "spm": -30.5991 }, "noiseShare": 0.157, "noiseShareUnitLeadfield": 0.960 } }
```
The values shown are this plan's measurements; the oracle writes its own.

**Versioning**: bump `oracleVersion` on any change of the oracle's maths, `schemaVersion` on any change of the JSON layout. Fixtures are committed. Regeneration is deterministic in the tables; the last digits of results may move with the numpy build, far below 1e-8. Size budget: at most 8 MB for `golden/` (estimate 4 to 5 MB: an 8-region case is about 0.3 MB).

**Synthetic DCM `.mat`** (`make_mat_fixtures.py`, needs scipy): a struct `DCM` shaped as `spm_dcm_csd` leaves it, 3 regions, 5 channels, 4 modes, spatial `IMG` with 2 modes per source:
`options.{model:"CMC", spatial:"IMG", analysis:"CSD", Nmodes:4}`; `Sname = {"a";"b";"c"}`; `A = {fwd, bwd, zeros}` (chain mask); `xU.X = zeros(1,0)`; `Ep` and `M.pE` with `A` (1 x 4 cell, -32 outside the mask, non-zero random inside), `G` (3 x 4), `T` (1 x 4), `S`, `D` (3 x 3), `a` (2 x 3), `b` (2 x 1), `c` (2 x 1), `d` (4 x 3), `f` (2 x 1), `J` (1 x 8), `L` (2 x 3), with `T`, `G`, `D`, `a`, `d` stored **sparse**; `M.dipfit.{type:"IMG", G:{5x2, 5x2, 5x2}, Ns:3, Nc:5}`; `M.U` (5 x 4); `xY.Hz = 4:45`; `xY.y = {42x4x4 complex}`; `Hc = {42x4x4 complex}`; `F = -1234.5`. `xY.y` and `Hc` are random and **not Hermitian**, so an index-order mistake shows. `synthetic_dcm.expected.json` holds the expected `table`, `extras`, `observed`, `fitted`, `freeEnergy` computed in Python from the same arrays by section 4.16.

**`narrowed.mat`** (hand-packed, uncompressed): `x` = double 2 x 3 `[[1,2,3],[4,5,6]]` stored as `miUINT8`; `y` = double 1 x 2 `[-300, 7]` stored as `miINT16` in a **small data element** (two int16 are 4 bytes); `z` = complex double 1 x 2, real part `miINT8` `[1,-2]`, imaginary part `miDOUBLE` `[0.5, 0.25]`; `s` = char `CMC` stored as `miUINT16`; `t` = logical 1 x 3 `[1,0,1]` stored as `miUINT8` with the logical flag. `narrowed.expected.json` lists dims, class, values.

---

## 5. Work packages

All three run in parallel. They share no file. They share this plan.

### WP `target-oracle`

- **Owns**: `oracle/dcm_oracle/`, `oracle/pyproject.toml`, `oracle/uv.lock`, `oracle/README.md`, `fixtures/target/`.
- **After**: none. **Needs**: none.
- **Deliverables**:
  - `oracle/pyproject.toml`: project `dcm-oracle`, Python >= 3.11, dependency `numpy`, optional group `mat` with `scipy`.
  - `oracle/dcm_oracle/`: `__init__.py` (`ORACLE_VERSION`, `SCHEMA_VERSION`), `tables.py` (presets, defaults, knob order, random tables), `cmc.py` (rates, links, populations), `reference.py` (base Jacobian from links, population-form transfers, SPM delay matrix and operator, split SPM route, literal eigen route, augmented lag state space, spectra, CSD, gaps), `jsonio.py` (tensor encoding, canonical dump, sha256), `selfcheck.py`, `make_fixtures.py`, `make_mat_fixtures.py`.
  - All files under `fixtures/target/` of section 4.18.
- **Commands** (from `sim/oracle`): `uv run python -m dcm_oracle.selfcheck`; `uv run python -m dcm_oracle.make_fixtures --out ../fixtures/target/golden`; `uv run --extra mat python -m dcm_oracle.make_mat_fixtures --out ../fixtures/target/mat`.
- **Rules**: independent of `src/target/` (do not read it). May copy from `oracle/spike/`. Check each ported line against the SPM source at the pinned commit; cite `file:line` in comments.
- **Done when**: `selfcheck` exits 0 and prints the T2 numbers inside their tolerances; fixtures exist, the manifest hashes match, `golden/` is under 8 MB; a second run of `make_fixtures` reproduces every table bit for bit; `git status` shows no change under `oracle/spike/`.

### WP `target-model`

- **Owns**: `src/target/index.ts`, `src/target/model/`.
- **After**: none. **Needs**: `foundation`.
- **Deliverables**: every file of section 3 under `model/`, `index.ts` as in 3.1, unit tests beside the code.
- **Imports from the other package**: `index.ts` imports `loadSpmMat`, `readMat` from `./mat/index` and types from `./mat/types`, with the signatures of section 3.4. Write against them; do not wait.
- **Unit tests to write** (`src/target/model/*.test.ts`): the default-table numbers of section 4.5; `J0` against a finite-difference Jacobian of a direct transcription of `spm_fx_cmc.m:170-197` (step 1e-6, agreement 1e-6 relative); `spmDelay(order 0)` equals `(I + D o J)^-1`; `transferSpm` equals `transferEigRaw` to 1e-7 on the default table; `transferElementwise` with kernel `none` equals `C (sI - J0)^-1 B`; the DCT factor `Mu` is 1 at `d = 0`; `validateTable` rejects each malformed field; `withKnobs(knobValues)` is the identity.
- **Done when**: `npm run typecheck`, `npm run lint`, and the unit tests pass; `target` satisfies `Target`; no import of `ml-matrix` or `fft.js` anywhere under `src/target/`; nothing under `src/target/` imports a Node built-in.

### WP `target-matloader`

- **Owns**: `src/target/mat/`.
- **After**: none. **Needs**: none.
- **Deliverables**: the five files of section 3.4 and unit tests.
- **Unit tests to write**: hand-built byte buffers for the header checks (v7.3, v4, big-endian, garbage, truncated), a small data element, a narrowed numeric type, a 2 x 2 sparse matrix, a nested struct with a cell, an empty matrix, an opaque element that is skipped, a compressed element (compress in the test with `zlibSync` from `fflate`); `dcmToFit` on `MatValue` trees built in the test for each error of section 4.16.
- **Done when**: typecheck, lint and unit tests pass; `src/target/mat/` imports only `fflate` and contract types; no Node built-in.

---

## 6. Acceptance test specifications

Location: `tests/acceptance/target/`. Tests import `target` from `../../../src/target` and types from `../../../src/contracts`, read fixtures with `node:fs` (`JSON.parse`), and may hold small local helpers (a complex Gaussian elimination, `relErr`). They do not import `src/target/model/*` or `src/target/mat/*`.

`relErr(a, b) = sqrt(sum |a - b|^2) / sqrt(sum |b|^2)` over all entries, complex.
"Every case" means every entry of `golden/manifest.json`.

| Id | Criterion | Builds | Asserts |
|---|---|---|---|
| T1-count | T1 | reads the manifest | at least 20 cases have `random: true`; cases cover 2..8 regions and all four presets |
| T1-base | T1 | for every case: `target.extras.stateSpace({...table, delayModel: "none"})` | `relErr` of `A` vs `base.J`, `B` vs `base.B`, `C` vs `base.C` each <= 1e-8 |
| T1-transfer | T1 | for every case and each of `none, lag, pure, spm`: `target.referencePlant({...table, delayModel}).transfer(freqs)` | shape `[F, M, N]`; `relErr` vs `models[m].transfer` <= 1e-8 |
| T1-csd | T1 | same plants, `await csd(freqs)` | `relErr` vs `models[m].csd` <= 1e-8; `freqs` echoed |
| T1-spm-jacobian | T1 | for every case: `target.extras.stateSpace({...table, delayModel: "spm"})` and `target.extras.spmDelayInfo(table)` | `relErr` of `A` vs `spm.delayedJ` and `B` vs `spm.delayedB` <= 1e-8; `outerIterations` and `innerMax` equal the fixture's; `converged` true |
| T1-lag-statespace | T1 | cases with `lag.stateSpace`: `stateSpace({...table, delayModel: "lag"})` | `n` equal; `relErr` of `A`, `B`, `C` <= 1e-8 |
| T1-eig | T1 | every case, `stability` for `none`, `lag`, `spm` | `|maxRealEig - fixture| <= 1e-6 * (1 + |fixture|)` |
| T1-links | T1 (extra) | every case: `requiredDynamics({...table, delayModel: "lag"})` | `populations` and `links` equal the fixture's (same order, `target`, `source`, `kind`, `knob`; `rate0`, `delay`, `tau` to 1e-12 relative); `knobs` ids equal `knobIds`; `knobValues` equal to 1e-15 |
| T2-oracle | T2 | reads `manifest.spikeReproduction` | `|maxRealEigSpm + 30.6| <= 0.05`; `|gapNoneVsSpm - 0.289| <= 0.005`; `|gapSpmFirstOrderVsSpm - 0.188| <= 0.005`; `|gapAllDelayedVsSpm - 0.174| <= 0.005` |
| T2-ts | T2 (extra) | `target.extras.delayGaps(target.defaultTable())`, `stability` with `spm` | the same four bounds from the TypeScript side; each also within 1e-6 of the manifest value |
| T2-contract-gaps | extra | same call | `|lagVsSpm - 0.379| <= 0.005`; `|pureVsSpm - 0.372| <= 0.005`; `|lagVsPure - 0.0210| <= 0.002`; `|lagVsNone - 0.196| <= 0.005` |
| T3-transfer | T3 | tables: the `table` of cases 000, 001, 002, 003..007 and the first 6 random cases; for each of `none, lag, pure`: `rd = target.requiredDynamics(t)`. The test builds, from `rd` only, `Z[p][p] = s^2 + 2s/tau_p + 1/tau_p^2`; for each link `Z[target][source] -= (rate/tau_target) * h`, `rate = rate0 * exp(rd.knobValues[knob])` if it has a knob, `h = 1` for `kind == "self"` or model `none`, `1/(1 + s*delay)` for `lag`, `exp(-s*delay)` for `pure`; `b[drive.target][drive.region] = drive.gain/tau_target`; solves `Z v = b`; region signal `y_r = sum weight * v_population`; `T = leadfield * y` | `relErr` vs `target.referencePlant(t).transfer(freqs)` <= 1e-8 on the case's `freqs` |
| T3-csd | T3 | same, `S = T diag(Gu) T^H + Gn + diag(Gs)` from `rd.spectra` | `relErr` vs `await plant.csd(freqs)` <= 1e-8 |
| T3-spm-throws | T3 | `requiredDynamics` on a table with `delayModel: "spm"` | throws; `err.code === "unsupported-delay-model"` |
| T4-spm-files | T4 | lists `fixtures/target/spm/*.mat`. **None**: one skipped test named `T4 SKIPPED: no SPM25 DCM .mat file in fixtures/target/spm; equality with SPM25 is UNVERIFIED`, plus a `console.warn` of the same text. **Some**: for each, `fit = target.loadSpmMat(bytes)`, `pred = target.extras.spmPredict(fit)` | `fit.fitted` defined; `relErr(pred.data, fit.fitted.data) <= 1e-6`; the number is printed. Threshold provisional (risk R3) |
| X-default | extra | `target.defaultTable()` | 4 regions; forward mask true exactly at `[3][0], [3][1], [2][3]`; backward is its transpose; `A` is 0 in the mask and -32 outside; `G`, `T`, `S`, `D`, `a`, `b`, `c` zero with the shapes of 4.11; `J` rows `[0,0,1,0,0,0,0,0]`; `L = 10 I`; `delayModel "lag"`; two calls share no array |
| X-knobs | extra | `target.knobsOf(target.defaultTable())` | 12 knobs with the ids of D6 in that order; `priorMean 0`, `priorVar 0.0625`, `min -2`, `max 2`; `extras.knobIndex(t, "A2[3<-4]") === 5` |
| X-presets | extra | `defaultTable({regions: n, preset})`, n = 2..8, four presets | masks as D7; knob counts `4(n-1)` or `4n(n-1)`; no diagonal; `stability` under `lag`: `maxRealEig < -20`; `regions: 1` and `regions: 9` throw `RangeError` |
| X-dynamics | extra | `requiredDynamics(defaultTable())` | 16 populations, taus 0.002, 0.002, 0.016, 0.028 per region, ids `r1.ss`..`r4.dp`; 52 links: 16 `self` with delay 0, 24 `intrinsic` with delay 0.001, 12 `extrinsic` with delay 0.008; the `rate0` values of 4.5 to 1e-12; each knob index 0..11 on exactly one link; 4 drives with gain 512 on populations 0, 4, 8, 12; readout `{region r, population 4r+1, weight 1}`; `knobValues` all 0 |
| X-lateral | extra | `requiredDynamics(defaultTable({regions: 3, preset: "full"}))` | extrinsic `rate0` magnitudes are 1/5 of the default table's per class |
| X-readout | extra | default table with `J[0][1] = 0.3` | `requiredDynamics` throws `readout-not-voltage`; `referencePlant(...).transfer` works |
| X-plant | extra | `p = target.referencePlant(t)`, default table | `p.outputs === 4`; `getKnobs` all 0; after `setKnobs(v)`, `getKnobs` equals `v`; `transfer` changes; `currentTable().A[1][2][3] === v[5]`; a plant built from `extras.withKnobs(t, v)` gives the same CSD to 1e-13; mutating `t` afterwards changes nothing; `setKnobs` of the wrong length throws; a frequency of 0 throws `bad-frequency` |
| X-csd | extra | default plant, 42 bins | every CSD slice Hermitian to 1e-12 relative; `csd` equals `extras.csdFromTransfer(p.transfer(f), f, extras.spectra(t))` to 1e-13 |
| X-spectra | extra | `extras.spectra` of a table with `a[1] = [0.3, -0.2]`, `b = [0.1, 0.2]`, `c = [[0.4, 0.1], [0.2, 0.9], ...]` | `innovation(10, 1) = exp(0.3) * 10^(-exp(-0.2))`; `noiseCommon(10) = exp(0.1 - 2) * 10^(-exp(0.2))`; `noiseSpecific(10, 1) = exp(0.2 - 2) * 10^(-exp(0.1))` (exponent of channel 0), each to 1e-13 |
| X-noise | extra | `extras.noiseShare` | default table: <= 0.20; with `L = I`: >= 0.90 |
| X-leadfield | extra | `L = extras.syntheticLeadfield(8, 4)`; `t8 = extras.withLeadfield(t, L)` | `L^T L = 100 I` to 1e-12; column sums 0 to 1e-12; `t8.c.length === 8`; plant `outputs === 8`; Frobenius norm of `T diag(Gu) T^H` equal to the 4-mode table's to 1e-10 relative |
| X-statespace | extra | `ss = extras.stateSpace(t)` for `lag`, default table | `ss.n === 68`; `C (sI - A)^-1 B` (test-local solve) equals `plant.transfer` to 1e-10; `stateSpace` for `pure` throws; `stability`: `none` -32.597, `lag` -31.604, `spm` -30.599, each +-0.01; `pure` gives `maxRealEig === null` |
| X-spm-diverge | extra | default table with all 12 knobs = 1.5, `delayModel "spm"` | `extras.spmDelayInfo(t).converged === false`; `referencePlant(t).transfer([10])` throws with code `spm-delay-not-converged` or `spm-delay-not-finite`; the same table with `delayModel "lag"` does not throw |
| X-planted | extra | default table vs `withKnobs` with knob 5 = 0.338, `lag` | CSD `relErr` between them in `[5e-4, 5e-3]` (measured 1.3e-3) |
| X-json | extra | `extras.parseTable(JSON.parse(JSON.stringify(t)))` | deep-equals `t`; a table with `G` of the wrong shape throws `bad-table` |
| X-mat-synthetic | extra | `target.loadSpmMat` on `mat/synthetic_dcm_v6.mat` and `_v7.mat` | `table`, `extras.d`, `extras.f`, `extras.gridHz`, `freeEnergy` equal `synthetic_dcm.expected.json` to 1e-12 (absolute, values are O(1)); `observed.data` and `fitted.data` equal to 1e-12 with shape `[42, 4, 4]`; `table.delayModel === "spm"`; both files give identical results; `extras.spmPredict(fit)` returns a finite `[42, 4, 4]` CSD |
| X-mat-narrowed | extra | `target.extras.readMat` on `mat/narrowed.mat` | dims, class, logical flag and values equal `narrowed.expected.json` exactly |
| X-mat-errors | extra | `loadSpmMat` on `mat/v73_header.bin`; on 200 random bytes (fixed in the test); on the first 300 bytes of `synthetic_dcm_v6.mat`; on a copy of the header with indicator `MI` | codes `mat-v73` (message matches `/7\.3/` and `/-v7/`), `mat-not-v5` or `mat-v4`, `mat-corrupt`, `mat-big-endian` |
| X-fixtures | extra | manifest and case files | `schemaVersion === 1`; every listed file exists and its SHA-256 matches; `spmSource.commit` has 40 hex digits |
| X-speed | extra | default `lag` plant, 42 bins, median of 5 calls of `transfer` after one warm-up | <= 200 ms (target 20 ms) |
| X-oracle-live | extra | only when the environment variable `ORACLE_LIVE=1` is set: runs `uv run python -m dcm_oracle.selfcheck` in `oracle/` | exit code 0. Otherwise skipped with a name that says so |

Expected precision (so a failure can be read): `T1-base`, `T1-lag-statespace`, `T1-links` about 1e-14; `T1-transfer` and `T1-csd` about 1e-13 for `none`, `lag`, `pure`, about 1e-11 for `spm`; `T1-spm-jacobian` about 1e-13; cases 008 to 010 about 1e-10.

---

## 7. Risks and open questions

### R1. The frozen `lag` model is 38% from SPM's operator (measured, certain)

See D2. The grand plan (section 2) and the spike results quote 18% for "machine with lagging followers vs SPM operator"; that machine had trimmed dampers. Nothing in this category breaks, but the number shown to the owner changes, and E4's quoted +0.07 was measured on the trimmed machine. Mitigation: both numbers are exposed (`lagVsSpm`, `allDelayedVsSpm`); the question is put to the owner. If the owner wants the 18% variant, it is a contract change (a damping correction term in `RequiredDynamics`), not something to slip in.

### R2. Discrepancies between the spike port and the SPM source (found by reading line by line)

None changes a number in `RESULTS.md`. All are handled in this plan.

1. `spike.py:195` uses one amplitude `c[0,0]` for the specific noise of every channel. SPM uses a per-channel amplitude and the exponent of channel 1 (`spm_csd_mtf_gu.m:77`). Equal at prior values.
2. The spike has no structured innovations (`P.d`, `spm_csd_mtf_gu.m:54-57`) and no filter (`P.f`, `spm_csd_mtf.m:164-174`). Both are 1 at prior values; both are non-trivial in a fitted `Ep`. Without them a loaded SPM table does not reproduce SPM's fitted CSD. Handled by `SpectralExtras` and `spmPredict`; see CR3.
3. The spike's Jacobian is analytic; SPM's is a forward difference with step `exp(-8)` (`spm_diff.m:39`, `:171`): -4.2e-9 relative on every sigmoid-mediated rate. Handled by the `spm_diff` slope option.
4. `spike.py:80` drops masked extrinsic entries; SPM keeps them at 2.5e-12 1/s. Relative effect below 1e-16.
5. `spike.py:75` gives the delay 1 ms to self links too and `transfer_true_delay` delays the restoring term. That is SPM's delay matrix, not the contract's `pure`. Handled by naming it `allDelayed`.
6. `spike.py` `links()` hard-codes 1 ms and 8 ms and ignores `th["D"]`. `probe.py:16-19` scales the delays through `D` and compares `transfer_ref` (scaled) with `transfer_true_delay` (unscaled). The rows of that sweep for scales other than 1 are wrong. They are not quoted in `RESULTS.md`.
7. The spike's knob order for the backward classes is not `spm_vec` order (D6).
8. numpy's `eig` balances; SPM calls `eig(..., 'nobalance')` (`spm_dcm_mtf.m:91`). Same mathematics.
9. The port of `spm_dcm_delay` (`spike.py:108-140`) matches the source line by line, including the order of the averaging and the convergence test and the final `inv(J + exp(-16) I)`.
10. SPM's own comment on `G(:,3)` disagrees with its code (4 vs 8); the spike and this plan follow the code.

### R3. Equality with SPM25 itself is unverified (criterion T4)

No SPM output file is in the repo. Until one arrives, the only evidence is that two independent ports of the source agree. Specific unknowns: the layout of a real saved `DCM` (the synthetic file is built from reading `spm_dcm_csd.m`, not from a real file); whether `DCM.M.dipfit.G` and `DCM.M.U` are present in the paper's files; MATLAB's eigen solver against ours on the conditioning. The 1e-6 threshold of `T4-spm-files` is an estimate: SPM's own eigen route carries `cond(V) * eps`, measured 5e-11 to 4e-7. If a real file gives a larger number, report it; do not relax the test.
Likelihood of a loader failure on the first real file: medium. The error messages name the missing field so it can be fixed quickly.

### R4. The reference depends on Foundation's eigen solver for `spm` only

For stable tables the eigenvectors multiply factors below 1e-13, so their quality is irrelevant. For cases 008 to 010 they matter: needed accuracy about 1e-9 with `cond(V)` about 4e5. A textbook Hessenberg-QR solver achieves this. If Foundation returns only eigenvalues, the adapter computes eigenvectors by inverse iteration (4.12). Likelihood of trouble: low.

### R5. SPM's delay operator fails for strong coupling

Measured: it does not converge when all 12 knobs are at +1.5, nor at `S = +1.4`. So the `spm` reference covers a smaller region of the knob box than `lag`. A fit that sends `spm` knobs far out will get an error from the plant (D12). The Experiment category only uses `spm` to generate data at given knobs, so this should not bite.

### R6. Knob bounds do not imply stability

With all knobs at +2 the `lag` reference is unstable for 8-region `H1` and `hub`. The transfer of an unstable linear system is still computed, but it describes nothing physical. `extras.stability` lets the viewer and the fit warn.

### R7. Fixture size

About 4 to 5 MB of JSON in git. If the owner objects, cut the random cases to 6 frequencies and drop `delayedJ` for regions above 4 (about 2 MB).

### R8. Low sensitivity to the planted difference

+0.338 on A{2} 4->3 moves the CSD by 0.13%. This is a property of the model, not a defect, but it bounds what E3 can achieve and explains why sub-percent machine accuracy is needed.

### Open questions for the owner

1. Keep `lag` as frozen (machine exact, gap to SPM 38%), or reopen it to include SPM's 1 ms self delay as a damper trim (gap 18%, needs a contract change)?
2. Can real SPM25 `DCM_*.mat` files from the paper be placed in `fixtures/target/spm/` (they are git-ignored there)? Without them T4 stays unverified.
3. Is source space (4 modes, `L = 10 I`) acceptable as the default, with the 8-mode synthetic lead field as an option?

### Contract change requests (the plan works without them)

| # | File | Change | Without it |
|---|---|---|---|
| CR1 | `contracts/target.ts`, `RequiredDynamics` | add `readonly knobValues: readonly number[]` (the table's knob values, order of `knobs`) | `target.requiredDynamics` already returns `RequiredDynamicsEx`, which has the field; `target.extras.knobValues(table)` gives the same |
| CR2 | `contracts/target.ts`, `TargetApi.defaultTable` | add `modes?: number` to the options | `extras.withLeadfield(t, extras.syntheticLeadfield(8, n))` |
| CR3 | `contracts/target.ts`, `DcmTable` | add `readonly spm?: { readonly d: number[][]; readonly f: [number, number]; readonly gridHz: readonly number[] }` | the values travel in `SpmFitDetailed.extras`; only `extras.spmPredict` uses them; a loaded table played through `referencePlant` has flat innovations |
| CR4 | `contracts/target.ts`, comment on `DcmTable.c` | say that only `c[0][1]` is used as the exponent, as SPM does | documented here and in `index.ts` |

### Dependency

`fflate` (runtime, `^0.8.2`; 0.8.4 is already in `node_modules` through `@types/three`): synchronous zlib inflate for `-v7` MAT files in the browser. `DecompressionStream` is asynchronous and `loadSpmMat` is synchronous. If refused: `-v7` files raise `MatError("mat-compressed-unsupported")` with the advice to save with `-v6`; `-v6` files (SPM's default) still load, and `X-mat-synthetic` runs on the v6 file only.
Python side, not in `package.json`: `numpy` (oracle) and `scipy` (only to write the synthetic `.mat` fixtures), declared in `oracle/pyproject.toml`.

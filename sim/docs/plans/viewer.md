# Viewer plan

Category 5 of `docs/GRAND_PLAN.md`. Review unit: `viewer`. Code in `src/viewer/`, entry `src/viewer/main.ts`, browser tests in `e2e/` and `tests/acceptance/viewer/`.

Written 2026-12-17 against the frozen contracts in `src/contracts/`. Checked before writing: Tweakpane 4.0.5 type declarations do not resolve without `@tweakpane/core` (tsc run), Tweakpane's number field reads `input.value` on a `change` event (source, `tweakpane.js` line 3488), `three`, `three/addons/controls/OrbitControls.js`, `uplot` and `tweakpane` all import in plain Node 22, and the mock formulas of section 4.9 give plausible numbers (numpy run, results quoted there).

---

## 1. Scope and boundaries

### 1.1 What the viewer is

The application the owner uses: a browser page with a 3D view of the machine, a control panel, a DCM table editor, a compute-test panel and a physical-data panel. Desktop first; readable on a phone.

The viewer contains **no physics**. It calls `TargetApi`, `MachineApi` and `ExperimentApi` inside Web Workers and draws the plain data that comes back. The only arithmetic the viewer does itself:

- unit conversion (m to mm, model Hz to machine Hz, model volts to metres);
- the project's one error metric (relative Frobenius error) on arrays it already holds;
- magnitude, phase and coherence of a cross-spectrum it already holds;
- ratios of two reported numbers (for example stick resonance over band top);
- test stimulus arrays for `MachineApi.simulate` (impulse, step, sine, white noise).

### 1.2 What it must deliver

Everything in GRAND_PLAN section 7, and acceptance criteria V1, V2, V3. Also a permanent, visible note that results are judged against the machine's own lag delay model and are not comparable with the paper's SPM gains, with the measured gap shown.

### 1.3 Boundaries

- May import: `src/contracts`, and the `index.ts` of `foundation`, `target`, `machine`, `experiment` (lint enforces this). Only **one file** imports the real categories: `src/viewer/real/backend.ts`.
- Does not edit `src/contracts/`, `package.json`, `tests/acceptance/`, `index.html`, `vite.config.ts`, `tsconfig.json`, `eslint.config.js`.
- Edits `playwright.config.ts` once (section 2, decision K9; listed as a change request with a fallback).
- Compute objects (`Plant`, `Contraption`, `RequiredDynamics`) never leave a worker. Only plain data crosses.

### 1.4 The design audience

A hardware person. So: the machine and its physical quantities come first (3D view, parts count, stiffness, stress, margins, forces). Every signal-processing term is explained in one line of plain words where it appears (texts in section 3.10). Units are always shown.

---

## 2. Key decisions

| # | Decision | Reason | Rejected |
|---|---|---|---|
| K1 | **Two workers from one script**: `live` (interactive recompute) and `lab` (rig measurement, fit, scenarios, traces, sweeps). | A scenario can run for minutes; the sliders must stay responsive. | One worker with a queue (sliders freeze during a scenario). |
| K2 | **Cancel = terminate the lab worker and start a new one.** | `ExperimentApi.run` and `fit` take no abort signal. Terminate is the only cancel that always works. Cost: the next lab job recompiles. | Cooperative cancel (needs a contract change). |
| K3 | **The live pipeline is staged and spectra come first**: reference, compile, spectra, then structure, animation, physical, modes, SPM gap. Stages up to spectra are never abandoned; later stages are dropped when a newer input waits. | V2 is about spectra. A pure "latest wins, abort always" rule starves the display during a drag. | Debounce by a fixed delay (adds the delay to every V2 measurement). |
| K4 | **Flow control in the client**: at most one request that has not yet returned spectra; the newest waiting input replaces older ones. | No queue builds up in the worker; no fixed debounce. | Sending every change (worker queue grows during a drag). |
| K5 | **The engine decides what to recompute** by comparing cache keys. The page always sends the whole input. A change of a gain only calls `setKnobs` and `csd`; `compile` runs only when the compile key changes (section 4.7). | The page does not need to know what is expensive. Works for both possible readings of the knob convention (section 7, Q1). | The page sends "what changed" (duplicates knowledge, easy to get wrong). |
| K6 | **The engine always copies the reference plant's knob vector onto the machine plant** and passes the same vector to `modes`, `harmonic`, `physical`, `simulate`. | `RequiredDynamics` carries no knob values (`rate = rate0 * exp(knob)`), so a fresh machine plant cannot know the table's gains. | Trusting the machine plant's initial knobs. |
| K7 | **Delay-model control**: `lag` and `none` apply to the machine and its reference. `pure` and `spm` apply to the **reference only**; the machine stays on `lag`, and the note turns into a warning that the error shown is the delay-model gap. | `requiredDynamics` is an error for `spm`; M2 covers only `none` and `lag`. This lets the owner see the gap directly in the spectra. | Hiding `pure` and `spm` (the gap would be a number with no picture). |
| K8 | **Tweakpane is kept** for the control panel, behind a thin adapter that (a) builds rows from a declarative control registry, (b) attaches `data-testid`, a unit and a help line, (c) gives logarithmic rows. Types come from a local shim. | Stack decision of the grand plan. The gaps (types, test ids, log scale, help text) are each a few lines. | Custom range inputs everywhere (more code, loses folders and theme). `@tweakpane/core` as a new dependency (not needed; shim is 30 lines). |
| K9 | **Locked acceptance tests are of two kinds** in `tests/acceptance/viewer/`: `*.test.ts` (vitest, Node, pure logic) and `*.spec.ts` (Playwright, drives the built app). `playwright.config.ts` gets a second project for the `*.spec.ts` files. | V1 to V3 are browser criteria; vitest runs in Node with no DOM. Vitest only collects `*.test.ts`, Playwright only `*.spec.ts`, so the two do not collide. | Leaving all browser tests to the implementers in `e2e/` (then V1 to V3 would not be locked). |
| K10 | **Stage-2 code is added, not edited in**: the real backend is one new file found with `import.meta.glob`; panels are plug-ins found with `import.meta.glob`. | Stage-1 and stage-2 packages own disjoint paths; swapping mock for real is adding one file. | A stub file that stage 2 overwrites (two packages own one path). |
| K11 | **Rendering components take narrow, generic inputs** (`SceneInput`, `Motion`, `ColourField`, plot series). They import nothing from the app. | The two stage-1 packages can work in parallel; the import direction is one-way (app imports render). | Components that read the app's result types (two-way dependency). |
| K12 | **The mock is a toy model, not a constant**: resonators per region with first-order coupling, an error model driven by every design control, and real geometry. An idealised mock machine equals the mock reference exactly. | Every control must visibly do something before the real categories exist (V1 on the mock). | A fixed recorded data set (controls would do nothing). |
| K13 | **V2 is measured strictly**: from the control's DOM event to the moment the magnitude plot has drawn spectra that include that change, at full fidelity, real backend, maximum over 5 moves. | Rule 3 of the grand plan: do not weaken a threshold. | A fast idealised preview counted as the refresh. |
| K14 | **Scenarios run at their own built-in conditions.** The panel says so. For the design on screen the panel offers "Measure" and "Fit back" that use the current table, design and rig. | `ExperimentApi.run(id, opts)` takes no table, design or rig. | Pretending scenarios follow the sliders. |
| K15 | **Rig measurement is on demand** (button), with an auto-measure switch that is off by default. Derived read-outs (samples, averages, machine-time length, noise in micrometres) update at once. | A rig run is a time simulation and may take seconds. | Auto-measure always (blocks the lab worker during slider drags). |
| K16 | **Colour-by "energy" is a proxy**: `0.5 * rmsForce * rmsDisplacement` per part, labelled as such. | `PartLoad` has no energy field. For a spring this product is the mean stored energy exactly. | Computing strain energy in the viewer from stiffness and shapes (physics in the viewer). |
| K17 | **Time traces use plain test signals** (tap, step, sine, white noise) through `MachineApi.simulate`. | The contract has no way to get the rig's own time series or its drive signal. | Building the model's 1/f drive in the viewer (that is Experiment's job). |
| K18 | **Stage 1 needs no other review unit** (`needs: []`). | It imports only `src/contracts`. | Waiting for `foundation` (no import from it). |

---

## 3. Module layout

`[A]` = package `viewer-app`, `[R]` = `viewer-render`, `[L]` = `viewer-lab`, `[D]` = `viewer-data` (section 5). Import direction inside the viewer: `[A]` may import `[R]`; `[R]` imports only contracts, `three`, `uplot`; `[L]` and `[D]` may import `[A]` and `[R]`.

```
src/viewer/
  main.ts                    [A] entry
  app/                       [A] shell, layout, header, dock, controller, results, debug hook
  controls/                  [A] control registry, apply, Tweakpane adapter
  state/                     [A] AppState, store, defaults, table operations, session
  worker/                    [A] protocol, engine, worker script, client, transport, backend loader
  mock/                      [A] mock TargetApi, MachineApi, ExperimentApi
  panels/spectra/            [A] dock panel: spectra, coherence, measure
  panels/table/              [A] dock panel: DCM table (wraps the editor component)
  theme/                     [R] tokens.css, theme.ts
  kit/                       [R] hash, format, glossary, small DOM helpers
  scene/                     [R] 3D scene
  plots/                     [R] uPlot components
  table/                     [R] DCM table editor component
  demo/                      [R] component demo page (loaded by main.ts with ?demo)
  real/                      [L] real backend and adapters (stage 2)
  panels/tests/              [L] dock panel: compute tests (stage 2)
  panels/physical/           [D] dock panel: physical data (stage 2)
  panels/build/              [D] dock panel: build sheet (stage 2)
e2e/shell/ [A]   e2e/components/ [R]   e2e/lab/ [L]   e2e/journey/ [D]
playwright.config.ts [A]
```

Implementers add private files freely inside their own directories. The names and signatures below are fixed because another package or a locked test uses them.

### 3.1 State `[A]`

`src/viewer/state/types.ts` (verbatim):

```ts
import type { DcmTable, DesignParams, RigConfig } from "../../contracts";

export type MaskPreset = "H1" | "chain" | "hub" | "full";
export type GainPreset = "spm-default" | "planted" | "random";
export type AnimSource = "harmonic" | "mode" | "trajectory" | "off";
export type ColourBy = "kind" | "stress" | "energy" | "displacement";
export type SpectraQuantity = "csd" | "transfer" | "coherence";

export interface TableMeta {
  regions: number;
  maskPreset: MaskPreset | "custom";
  gainPreset: GainPreset | "custom";
  /** Lead field of the table as delivered by defaultTable or an import, before the signal-scale slider. */
  baseL: number[][];
  signalScale: number;
  randomSeed: number;
}

export interface ViewState {
  anim: { source: AnimSource; freqHz: number; driveRegion: number; modeIndex: number; playing: boolean; cyclesPerSecond: number };
  exaggeration: number;
  colourBy: ColourBy;
  show: { frame: boolean; signalPaths: boolean; labels: boolean };
  spectra: { quantity: SpectraQuantity; row: number; col: number; overlaySpm: boolean; overlayPure: boolean; overlayMeasured: boolean };
  autoMeasure: boolean;
  lastFiniteBandwidthHz: number;
  activePanel: string;
  selectedPart: string | null;
}

/** The single state object. Everything the user can set lives here and nowhere else. */
export interface AppState {
  schema: 1;
  table: DcmTable;
  tableMeta: TableMeta;
  design: DesignParams;
  rig: RigConfig;
  view: ViewState;
}

export type Domain = "table" | "design" | "rig" | "view";
```

Default view state: `anim {harmonic, 10, 0, 0, true, 1}`, `exaggeration 1`, `colourBy "kind"`, `show` all true, `spectra {csd, 0, 0, false, false, true}`, `autoMeasure false`, `lastFiniteBandwidthHz 2000`, `activePanel "spectra"`, `selectedPart null`.

`src/viewer/state/store.ts`:

```ts
export interface ChangeInfo { rev: number; paths: string[]; domains: ReadonlySet<Domain>; source: string }
export interface Store {
  readonly rev: number;                       // +1 on every change
  get(): AppState;                            // treat as immutable
  set(path: string, value: unknown, source?: string): void;      // dotted path, e.g. "design.stick.diameter"
  replace(next: AppState, source?: string): void;                // paths found by deep comparison
  subscribe(cb: (state: AppState, change: ChangeInfo) => void): () => void;   // called synchronously
}
export function createStore(initial: AppState): Store;
```

Rules: updates are immutable (new objects along the changed path). A change whose new value deep-equals the old one is ignored (no `rev` bump, no callback). Domain of a path: prefix `table` or `tableMeta` gives `table`; `design`, `rig`, `view` give themselves.

`src/viewer/state/defaults.ts`:

```ts
export function defaultView(): ViewState;
export function defaultState(d: DefaultsView): AppState;       // DefaultsView: section 3.4
/** Installs a new table: sets tableMeta.regions, baseL = table.L, signalScale = 1; clamps view.anim.driveRegion, view.spectra.row, view.spectra.col. */
export function installTable(state: AppState, table: DcmTable, meta?: Partial<Pick<TableMeta, "maskPreset" | "gainPreset">>): AppState;
```

`src/viewer/state/tableOps.ts` (all pure, never mutate the argument):

```ts
export interface Cell { cls: 0 | 1 | 2 | 3; target: number; source: number }      // 0-based
export function maskFor(table: DcmTable, cls: 0 | 1 | 2 | 3): boolean[][];          // forward for 0,1; backward for 2,3
export function knobCells(table: DcmTable): Cell[];                                 // masked, off-diagonal cells; order cls, target, source
export function parseKnobId(id: string): Cell | null;                               // "A2[3<-4]" -> {cls:1,target:2,source:3}
export function setGain(table: DcmTable, cell: Cell, value: number): DcmTable;
export function toggleMask(table: DcmTable, dir: "forward" | "backward", target: number, source: number, on: boolean): DcmTable;
export function applyGainPreset(table: DcmTable, preset: GainPreset, seed?: number): DcmTable;
export function plantedAvailable(table: DcmTable): boolean;                         // regions >= 4 and mask.forward[2][3]
export function scaleLeadField(baseL: number[][], s: number): number[][];
export function machineDelayModel(d: DelayModel): "none" | "lag";                   // none -> none, everything else -> lag
export function validateTable(x: unknown): { ok: true; table: DcmTable } | { ok: false; errors: string[] };
export function exportTable(table: DcmTable): string;                               // JSON text, section 4.12
export function importTable(text: string): { ok: true; table: DcmTable } | { ok: false; errors: string[] };
```

`src/viewer/state/session.ts`: `exportSession(state): string`, `importSession(text): { ok: true; state: AppState } | { ok: false; errors: string[] }`. `Infinity` is written as the string `"Infinity"` and read back.

### 3.2 Control registry `[A]`

`src/viewer/controls/registry.ts`:

```ts
export interface ControlDef {
  readonly id: string;                 // DOM test id is "ctl-" + id
  readonly folder: "model" | "machine" | "sticks" | "followers" | "tolerance" | "rig" | "view";
  readonly label: string;              // includes the unit, e.g. "Stick thickness (mm)"
  readonly help: string;               // one line of plain words, 20 to 140 characters
  readonly kind: "slider" | "int" | "select" | "toggle";
  readonly path: string;               // dotted path into AppState of the stored (SI) value
  readonly domain: Domain;
  readonly min?: number; readonly max?: number; readonly step?: number;    // in shown units
  readonly scale?: "linear" | "log";
  readonly zeroAtMin?: boolean;        // log sliders only: the lowest stop means 0
  readonly factor?: number;            // shown = stored * factor (default 1)
  readonly options?: readonly (string | number)[] | "materials" | "regions";
  readonly special?: "regions" | "maskPreset" | "signalScale" | "followerIdeal";
}
export const CONTROLS: readonly ControlDef[];
export const CONTROL_IDS: readonly string[];        // CONTROLS.map(c => c.id), same order
```

`src/viewer/controls/apply.ts`:

```ts
export interface ApplyResult {
  state: AppState;
  /** Set by "regions" and "mask-preset": the controller must fetch this table from the worker and install it. */
  tableRequest?: { regions: number; preset: MaskPreset; delayModel: DelayModel };
}
/** Pure. `shown` is in shown units (mm, g, %, ...). Never mutates `state`. Unknown id throws. */
export function applyControl(state: AppState, id: string, shown: number | string | boolean): ApplyResult;
/** Stored value converted to shown units. */
export function shownValue(state: AppState, id: string): number | string | boolean;
```

The registry (ids are fixed; implementers may polish label and help wording but not ids, paths, units or factors). Ranges are in shown units. If a default from the backend lies outside a range, the range is widened to include it.

| id | folder | label | kind | path | factor | range or options | help |
|---|---|---|---|---|---|---|---|
| `regions` | model | Regions (nodes) | int | `tableMeta.regions` | 1 | 2 to 8 | How many brain regions the table has. Each region becomes one group of moving masses. |
| `mask-preset` | model | Link pattern | select | `tableMeta.maskPreset` | | H1, chain, hub, full | Which regions are linked. H1 is the paper's four-region pattern. |
| `delay-model` | model | Delay model | select | `table.delayModel` | | lag, none, pure, spm | How link delays are treated. The machine can only do "lag" or "none"; "pure" and "spm" change the reference only. |
| `signal-scale` | model | Signal scale (x) | slider log | `tableMeta.signalScale` | 1 | 0.1 to 1000 | Multiplies the lead field. Small values bury the signal in channel noise. |
| `variant` | machine | Machine variant | select | `design.variant` | | full, reduced | Full: one mass per population. Reduced: one resonator per region (its error is reported, not judged). |
| `idealised` | machine | Ideal parts | toggle | `design.idealised` | | | Massless sticks and exact parts. Shows the error that comes from the concept alone. |
| `isolation` | machine | Link isolation | slider | `design.isolation` | 1 | 0 to 1, step 0.01 | 1 = powered one-way links. 0 = plain sticks that push back on the source. |
| `mass` | machine | Moving mass (g) | slider log | `design.mass` | 1000 | 1 to 200 | Mass of each moving unit. Stiffness and damping scale with it. |
| `time-scale` | machine | Time scale (x) | slider log | `design.timeScale` | 1 | 0.1 to 100 | Machine time over model time. 10 means the machine runs ten times slower than the brain model. |
| `metres-per-volt` | machine | Travel per model volt (um) | slider log | `design.metresPerVolt` | 1e6 | 1 to 10000 | How far a mass moves for one unit of the model's signal. |
| `gravity` | machine | Gravity | toggle | `design.gravity` | | | Include the weight of the masses on the sticks. |
| `stick-diameter` | sticks | Stick thickness (mm) | slider | `design.stick.diameter` | 1000 | 0.3 to 6, step 0.01 | Rod diameter. Stiffness goes with the 4th power of this. |
| `stick-scale-suspension` | sticks | Suspension sticks (x) | slider log | `design.stickDiameterScale.suspension` | 1 | 0.25 to 4 | Thickness factor for the sticks that hold each mass. |
| `stick-scale-intrinsic` | sticks | Sticks inside a region (x) | slider log | `design.stickDiameterScale.intrinsic` | 1 | 0.25 to 4 | Thickness factor for link sticks between masses of one region. |
| `stick-scale-extrinsic` | sticks | Sticks between regions (x) | slider log | `design.stickDiameterScale.extrinsic` | 1 | 0.25 to 4 | Thickness factor for link sticks between regions. |
| `stick-length` | sticks | Stick length (mm) | slider | `design.stick.length` | 1000 | 20 to 300, step 1 | Free length of a stick. Stiffness falls with the 3rd power of this. |
| `material` | sticks | Stick material | select | `design.stick.material` | | `"materials"` | Sets stiffness, density and allowable stress of the rods. |
| `follower-bandwidth` | followers | Follower bandwidth (Hz) | slider log | `design.followerBandwidthHz` | 1 | 20 to 20000 | How fast a powered link can follow, beyond the lag that stands for the link delay. |
| `follower-ideal` | followers | Ideal followers | toggle | `design.followerBandwidthHz` | | special | Followers with no extra lag (bandwidth infinite). |
| `tol-diameter` | tolerance | Rod diameter scatter (%) | slider | `design.tolerance.diameterPct` | 1 | 0 to 2, step 0.05 | Random error of each rod's diameter (one standard deviation). |
| `tol-mass` | tolerance | Mass scatter (%) | slider | `design.tolerance.massPct` | 1 | 0 to 5, step 0.1 | Random error of each mass. |
| `tol-damper` | tolerance | Damper scatter (%) | slider | `design.tolerance.damperPct` | 1 | 0 to 10, step 0.1 | Random error of each damper constant. |
| `tol-seed` | tolerance | Scatter seed | int | `design.tolerance.seed` | 1 | 0 to 9999 | Picks one particular set of random part errors. |
| `rig-duration` | rig | Record length (s) | slider log | `rig.duration` | 1 | 1 to 600 | Length of one measurement, in model time. Longer records give smoother spectra. |
| `rig-fs` | rig | Sample rate (Hz) | select | `rig.fs` | | 125, 250, 500, 1000, 2000 | Sensor samples per second of model time. |
| `rig-sensor-noise` | rig | Sensor noise (model V rms) | slider log | `rig.sensorNoise` | 1 | 1e-6 to 1, `zeroAtMin` | Noise of each displacement sensor, per sample. Lowest stop = no noise. |
| `rig-drive-level` | rig | Drive level (x) | slider log | `rig.driveLevel` | 1 | 0.01 to 100 | Strength of the random drive, as a multiple of the model's own. |
| `rig-estimator` | rig | Spectrum estimator | select | `rig.estimator` | | welch, mar | Welch: average of many short spectra. MAR: fit a prediction model first (what the paper's pipeline does). |
| `rig-mar-order` | rig | MAR order | int | `rig.marOrder` | 1 | 2 to 32 | How many past samples the prediction model uses. The pipeline uses 8. |
| `rig-seed` | rig | Noise seed | int | `rig.seed` | 1 | 0 to 9999 | Picks one particular random drive and sensor noise. |
| `rig-auto-measure` | rig | Measure after each change | toggle | `view.autoMeasure` | | | Re-run the rig measurement automatically. Slow designs make this sluggish. |
| `anim-source` | view | Motion shown | select | `view.anim.source` | | harmonic, mode, trajectory, off | Harmonic: steady shaking at one frequency. Mode: one natural vibration shape. Trajectory: a simulated run. |
| `anim-freq` | view | Shake frequency (Hz, model) | slider | `view.anim.freqHz` | 1 | 1 to 100, step 0.5 | Frequency of the steady shaking that is shown. |
| `anim-drive-region` | view | Shaken region | select | `view.anim.driveRegion` | | `"regions"` | Which region's drive actuator does the shaking. |
| `anim-mode` | view | Mode number | int | `view.anim.modeIndex` | 1 | 0 to (modes - 1) | Which natural vibration shape is shown. |
| `anim-playing` | view | Play | toggle | `view.anim.playing` | | | Run or freeze the motion. |
| `anim-speed` | view | Display speed (cycles/s) | slider | `view.anim.cyclesPerSecond` | 1 | 0.1 to 4, step 0.1 | Slow-motion speed on screen. Does not change the physics. |
| `exaggeration` | view | Motion exaggeration (x) | slider | `view.exaggeration` | 1 | 0 to 4, step 0.05 | Real motion is far too small to see. 1 makes the largest motion 4 % of the machine size. |
| `colour-by` | view | Colour by | select | `view.colourBy` | | kind, stress, energy, displacement | Colour parts by what they are, or by a physical load. |
| `show-frame` | view | Show frame | toggle | `view.show.frame` | | | Show or hide the fixed frame. |
| `show-signal-paths` | view | Show signal paths | toggle | `view.show.signalPaths` | | | Show the sensor-to-follower connection of each powered link. |
| `show-labels` | view | Show region labels | toggle | `view.show.labels` | | | Show region names in the 3D view. |

42 controls. Special behaviour:

- `regions`: sets `tableMeta.regions`; if `maskPreset` is `H1` and regions is not 4, sets `maskPreset` to `chain`; returns `tableRequest`.
- `mask-preset`: sets `tableMeta.maskPreset`; `H1` forces `regions = 4`; returns `tableRequest`.
- `signal-scale`: sets `tableMeta.signalScale = s` and `table.L = scaleLeadField(tableMeta.baseL, s)`.
- `follower-ideal`: `true` stores the current finite bandwidth in `view.lastFiniteBandwidthHz` and sets `design.followerBandwidthHz = Infinity`; `false` restores it. `follower-bandwidth` is disabled while ideal.
- Enabled only when relevant: `rig-mar-order` (estimator `mar`), `anim-freq` and `anim-drive-region` (source `harmonic`), `anim-mode` (source `mode`).

`src/viewer/controls/tp.ts` is the Tweakpane type shim (K8):

```ts
export interface TpChange<T> { value: T; last: boolean }
export interface TpBinding<T = unknown> { readonly element: HTMLElement; disabled: boolean; hidden: boolean; on(ev: "change", h: (e: TpChange<T>) => void): TpBinding<T>; refresh(): void; dispose(): void }
export interface TpButton { readonly element: HTMLElement; disabled: boolean; on(ev: "click", h: () => void): TpButton }
export interface TpFolder {
  readonly element: HTMLElement; expanded: boolean; hidden: boolean;
  addFolder(p: { title: string; expanded?: boolean }): TpFolder;
  addBinding<O extends object, K extends keyof O>(obj: O, key: K, params?: Record<string, unknown>): TpBinding<O[K]>;
  addButton(p: { title: string; label?: string }): TpButton;
  refresh(): void; dispose(): void;
}
/** `new Pane({ container })` cast to the shim. The runtime object has all these members. */
export function createPane(container: HTMLElement): TpFolder;
```

`src/viewer/controls/pane.ts`: `buildControlPane(container: HTMLElement, ctx: { store: Store; defaults: DefaultsView; onControl(id: string, shown: number | string | boolean, last: boolean): void }): { refresh(): void; setOptions(id: string, options: readonly (string | number)[]): void; setRange(id: string, min: number, max: number): void; dispose(): void }`. DOM rules in section 3.9.

### 3.3 Backend and worker `[A]`

`src/viewer/worker/backend.ts`:

```ts
export type BackendKind = "mock" | "real";
export type GeomKey = "diameter" | "length" | "mass" | "stiffness" | "damping" | "gain";
export interface BackendHints { propAliases?: Partial<Record<GeomKey, readonly string[]>> }
export interface Backend {
  readonly kind: BackendKind;
  readonly target: TargetApi;
  readonly machine: MachineApi;
  readonly experiment: ExperimentApi;
  readonly hints?: BackendHints;
}
/** "auto" = real if src/viewer/real/backend.ts exists, else mock. Asking for "real" when it is absent rejects. */
export async function loadBackend(want: BackendKind | "auto"): Promise<Backend>;
```

Implementation rule: the real backend is found with `import.meta.glob<{ realBackend: () => Promise<Backend> }>("../real/backend.ts")`. In stage 1 the glob is empty, so `auto` gives the mock. In stage 2 the file exists: **adding `src/viewer/real/backend.ts` is the whole swap.** The mock is imported with a dynamic `import("../mock/index")` so it stays a separate chunk. The page chooses with the URL: `?backend=mock`, `?backend=real`, default `auto`.

`src/viewer/real/backend.ts` `[L]` exports `realBackend(): Promise<Backend>`; it is the only file that imports `../../target/index`, `../../machine/index`, `../../experiment/index`.

### 3.4 Worker protocol `[A]`

`src/viewer/worker/protocol.ts` (verbatim; all payloads are plain data and structured-cloneable):

```ts
import type { BuildSheet, DcmTable, DelayModel, DesignParams, KnobSpec, LimitCheck, Material, Part, PartLoad,
  PopulationKind, Report, RigConfig, Scenario } from "../../contracts";
import type { AnimSource, MaskPreset } from "../state/types";
import type { BackendKind, GeomKey } from "./backend";

export type WorkerRole = "live" | "lab";
/** Same layout as contracts CTensor: row-major, re and im separate. */
export interface CArr { shape: number[]; re: Float64Array; im: Float64Array }
/** csd [F, M, M]; transfer [F, M, U] or null when the plant has no transfer(). */
export interface SpectraSet { csd: CArr; transfer: CArr | null }

export interface LiveInput {
  rev: number;                                   // store revision this input was built from
  table: DcmTable;
  design: DesignParams;
  driveLevel: number;                            // rig.driveLevel
  anim: { source: AnimSource; freqHz: number; driveRegion: number; modeIndex: number };
}
export interface LabInput { table: DcmTable; design: DesignParams; rig: RigConfig }

export interface DefaultsView {
  backend: BackendKind; table: DcmTable; design: DesignParams; rig: RigConfig;
  materials: Record<string, Material>; scenarios: Scenario[]; freqs: Float64Array;   // PAPER_FREQS_HZ
}
export interface SpectraView {
  rev: number; freqs: Float64Array; outputs: number; inputs: number; regions: string[];
  knobs: KnobSpec[]; knobValues: Float64Array;
  referenceModel: DelayModel; machineModel: "none" | "lag";
  reference: SpectraSet; machine: SpectraSet;
  /** Relative Frobenius error, machine against reference. transfer is null when either plant lacks transfer(). */
  error: { transfer: number | null; csd: number };
  recompiled: boolean;
  timing: { referenceMs: number; compileMs: number; spectraMs: number };
}
export interface PartView extends Omit<Part, "nodes" | "props"> {
  nodes: number[]; props: Record<string, number>;
  stickClass?: "suspension" | "intrinsic" | "extrinsic";
  geom: Partial<Record<GeomKey, number>>;
}
export interface MachineView {
  nodes: Float32Array;                           // [N * 3] rest positions, metres
  parts: PartView[];
  regions: string[];
  populations: { id: string; region: number; kind: PopulationKind; tau: number }[];
  links: { target: number; source: number; kind: "self" | "intrinsic" | "extrinsic"; rate0: number; delay: number; knob?: number }[];
  checks: LimitCheck[]; buildSheet: BuildSheet; params: DesignParams;
}
export interface AnimView {
  source: "harmonic" | "mode"; label: string;
  re: Float32Array; im: Float32Array;            // [N * 3] complex displacement
  freqHzModel?: number; freqHzMachine?: number; driveRegion?: number; modeIndex?: number;
}
export interface PhysicalView { loads: PartLoad[]; driveLevel: number }
export interface ModesView { modes: { index: number; freqHz: number; freqHzModel: number; zeta: number; kind: "population" | "parasitic" }[] }
export interface GapView {
  machineModel: "none" | "lag";
  /** relErr(a = reference under machineModel, b = reference under "spm") and the same against "pure". */
  vsSpmTransfer: number | null; vsSpmCsd: number | null; vsPureTransfer: number | null;
  spm: SpectraSet | null; pure: SpectraSet | null; error?: string;
}
export interface StagePayloads { spectra: SpectraView; machine: MachineView; anim: AnimView; physical: PhysicalView; modes: ModesView; gap: GapView }
export type StageName = keyof StagePayloads;

export interface MeasuredView { freqs: Float64Array; csd: CArr; rig: RigConfig; plantName: string; ms: number }
export interface FitSpec {
  plant: "reference" | "machine" | "rig";        // what sits in the fit loop
  data: "reference" | "rig";                     // where the target spectra come from
  options?: { maxIterations?: number; fdStep?: number; noise?: number | "estimate" };
}
export interface FitView {
  spec: FitSpec; ids: string[]; labels: string[];
  truth: Float64Array; start: Float64Array; recovered: Float64Array; sd: Float64Array;
  maxAbsError: number; residual: number; iterations: number; converged: boolean; evaluations: number; logEvidence: number;
  trace: { iteration: number; cost: number; knobs: Float64Array }[]; ms: number;
}
export interface TraceSpec {
  signal: "impulse" | "step" | "sine" | "noise"; region: number; amplitude: number; freqHz: number; seed: number;
  duration: number; fs: number;                  // model seconds, model Hz
  recordNodes: boolean;
}
export interface TraceView {
  spec: TraceSpec; dt: number; steps: number; timeScale: number; metresPerVolt: number;
  readout: Float32Array[];                       // one per region, model volts
  drive: Float32Array;                           // the driven region's input
  frames?: { data: Float32Array; count: number; stride: number };   // [count * N * 3] metres, every `stride` steps
  ms: number;
}
export interface SweepSpec { fMin: number; fMax: number; points: number }      // model Hz, log spaced
export interface SweepView { freqs: Float64Array; freqsMachine: Float64Array; machine: CArr | null; reference: CArr | null; ms: number }
export interface SpmView { table: DcmTable; observed?: { freqs: Float64Array; csd: CArr }; fitted?: { freqs: Float64Array; csd: CArr }; freeEnergy?: number }

export type ToWorker =
  | { t: "init"; role: WorkerRole; backend: BackendKind | "auto" }
  | { t: "defaults"; id: number }
  | { t: "defaultTable"; id: number; regions: number; preset: MaskPreset; delayModel: DelayModel }
  | { t: "loadSpm"; id: number; bytes: Uint8Array }
  | { t: "live"; id: number; input: LiveInput }
  | { t: "measure"; id: number; input: LabInput }
  | { t: "fit"; id: number; input: LabInput; spec: FitSpec }
  | { t: "scenario"; id: number; scenarioId: string; seed?: number }
  | { t: "trace"; id: number; input: LabInput; spec: TraceSpec }
  | { t: "sweep"; id: number; input: LabInput; spec: SweepSpec };

export type JobResult =
  | { kind: "defaults"; payload: DefaultsView } | { kind: "table"; payload: DcmTable } | { kind: "spm"; payload: SpmView }
  | { kind: "measure"; payload: MeasuredView } | { kind: "fit"; payload: FitView } | { kind: "scenario"; payload: Report }
  | { kind: "trace"; payload: TraceView } | { kind: "sweep"; payload: SweepView };

export type FromWorker =
  | { t: "ready"; role: WorkerRole; backend: BackendKind }
  | { [S in StageName]: { t: "stage"; id: number; stage: S; payload: StagePayloads[S]; ms: number } }[StageName]
  | { t: "settled"; id: number; outcome: "complete" | "superseded"; totalMs: number }
  | { t: "result"; id: number; result: JobResult }
  | { t: "progress"; id: number; fraction: number; note: string }
  | { t: "fitIteration"; id: number; iteration: number; cost: number; knobs: Float64Array }
  | { t: "warning"; id?: number; code: string; message: string }
  | { t: "error"; id: number; stage?: string; message: string };
```

`src/viewer/worker/engine.ts` (runs inside the worker; also runs in Node for tests):

```ts
export interface EngineOptions { now?: () => number; yieldFn?: () => Promise<void> }
export class Engine {
  constructor(backend: Backend, post: (msg: FromWorker, transfer?: Transferable[]) => void, opts?: EngineOptions);
  /** Never throws. Every failure leaves as { t: "error" }. */
  handle(msg: ToWorker): void;
  /** Resolves when nothing is running or queued. For tests. */
  idle(): Promise<void>;
}
```

`src/viewer/worker/worker.ts`: the worker script. On `init` it calls `loadBackend`, builds an `Engine`, posts `ready`; then forwards every message to `engine.handle`.

`src/viewer/worker/transport.ts`:

```ts
export interface Transport { post(msg: ToWorker, transfer?: Transferable[]): void; onMessage(cb: (msg: FromWorker) => void): void; terminate(): void }
/** A real Worker: new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }). */
export function workerTransport(role: WorkerRole, backend: BackendKind | "auto"): Transport;
/** In-process pair for tests. Messages are delivered in a later macrotask, in order. After terminate() nothing more is delivered in either direction. */
export function loopbackTransport(backend: Backend, role: WorkerRole, opts?: EngineOptions): { transport: Transport; engine: Engine };
```

`src/viewer/worker/client.ts`:

```ts
export class CancelledError extends Error { override name: "CancelledError" }
export interface JobHandle<T> { readonly id: number; readonly promise: Promise<T> }
export interface LiveClient {
  readonly busy: boolean;
  submit(input: LiveInput): void;                                   // flow-controlled, newest wins (section 4.7)
  onStage<S extends StageName>(stage: S, cb: (payload: StagePayloads[S], info: { id: number; ms: number }) => void): () => void;
  onSettled(cb: (info: { id: number; outcome: "complete" | "superseded"; totalMs: number }) => void): () => void;
  onBusy(cb: (busy: boolean) => void): () => void;
  onError(cb: (e: { stage?: string; message: string }) => void): () => void;
  onWarning(cb: (w: { code: string; message: string }) => void): () => void;
  defaults(): Promise<DefaultsView>;
  defaultTable(regions: number, preset: MaskPreset, delayModel: DelayModel): Promise<DcmTable>;
  loadSpm(bytes: Uint8Array): Promise<SpmView>;
  dispose(): void;
}
export interface LabClient {
  readonly busy: boolean;
  measure(input: LabInput): JobHandle<MeasuredView>;
  fit(input: LabInput, spec: FitSpec, onIteration?: (it: { iteration: number; cost: number; knobs: Float64Array }) => void): JobHandle<FitView>;
  scenario(scenarioId: string, seed?: number, onProgress?: (fraction: number, note: string) => void): JobHandle<Report>;
  trace(input: LabInput, spec: TraceSpec): JobHandle<TraceView>;
  sweep(input: LabInput, spec: SweepSpec): JobHandle<SweepView>;
  /** Terminates the worker, rejects every open job with CancelledError, starts a fresh worker lazily. */
  cancelAll(): void;
  onBusy(cb: (busy: boolean) => void): () => void;
  dispose(): void;
}
/** `makeTransport` is called once at start and again after each cancelAll. */
export function createLiveClient(makeTransport: () => Transport): LiveClient;
export function createLabClient(makeTransport: () => Transport): LabClient;
```

`src/viewer/worker/numeric.ts`: `relFrobenius(a: CArr, b: CArr): number` (section 4.1), `toCArr(t: CTensor): CArr` (copies), `stableKey(x: unknown): string` (JSON with `Infinity` written as `"Infinity"`).

`src/viewer/worker/drive.ts`: `makeDrive(spec: TraceSpec, regions: number): Float64Array[]` (section 4.8).

### 3.5 Mock `[A]`

`src/viewer/mock/index.ts`: `createMockBackend(opts?: { delayScale?: number }): Backend`. `delayScale` multiplies every artificial wait (default 1; tests pass 0). Full specification in section 4.9.

### 3.6 App shell `[A]`

`src/viewer/app/panelApi.ts` (verbatim):

```ts
export interface ResultsMap {
  defaults: DefaultsView; spectra: SpectraView; machine: MachineView; anim: AnimView; physical: PhysicalView;
  modes: ModesView; gap: GapView; measured: MeasuredView; fit: FitView; trace: TraceView; sweep: SweepView;
  reports: Record<string, Report>;
}
export interface ResultsStore {
  get<K extends keyof ResultsMap>(key: K): ResultsMap[K] | undefined;
  set<K extends keyof ResultsMap>(key: K, value: ResultsMap[K]): void;
  /** Calls back at once if a value exists, then on every set. */
  on<K extends keyof ResultsMap>(key: K, cb: (value: ResultsMap[K]) => void): () => void;
  /** true from the moment a newer input was submitted until this key is set again. */
  isStale(key: keyof ResultsMap): boolean;
  onStale(cb: (key: keyof ResultsMap, stale: boolean) => void): () => void;
}
export interface AppContext {
  readonly store: Store; readonly results: ResultsStore;
  readonly live: LiveClient; readonly lab: LabClient;
  readonly scene: SceneView; readonly latency: LatencyMeter; readonly backend: BackendKind;
  labInput(): LabInput;                                   // snapshot of table, design, rig
  select(partId: string | null): void;                    // shared selection: 3D view and tables
  toast(kind: "info" | "warn" | "error", text: string): void;
}
export interface PanelHandle { onShow?(): void; onHide?(): void; dispose?(): void }
/** A dock panel. Each src/viewer/panels/<id>/index.ts exports `panel: PanelDef`. */
export interface PanelDef { readonly id: string; readonly title: string; readonly order: number; mount(host: HTMLElement, ctx: AppContext): PanelHandle | void }
```

The dock finds panels with `import.meta.glob<{ panel: PanelDef }>("../panels/*/index.ts", { eager: true })` and sorts by `order`: `spectra` 10, `table` 20, `tests` 30, `physical` 40, `build` 50. Tab button `data-testid="tab-<id>"`, panel root `data-testid="panel-<id>"`. A panel is mounted on first show.

Other files: `app/app.ts` exports `startApp(root: HTMLElement, opts?: { backend?: BackendKind | "auto" }): Promise<void>`; `app/latency.ts` exports `LatencyMeter` (section 4.15); `app/colour.ts` exports `colourField(by: ColourBy, machine: MachineView, physical: PhysicalView | undefined): ColourField | null` (section 4.6); `app/derive.ts` exports `entrySeries`, `coherence` (section 4.2); `app/sceneInput.ts` exports `toSceneInput(m: MachineView): SceneInput`; `app/files.ts` exports `download(name: string, text: string, mime: string): void` and `pickFile(accept: string): Promise<File | null>`; `app/debugHook.ts` installs `window.__viewer` (section 3.11).

`main.ts`: reads the URL. `?demo` loads the demo with `import.meta.glob("./demo/demo.ts")` (so `[A]` compiles before `[R]` exists). Otherwise it calls `startApp(document.getElementById("app")!, { backend })`.

### 3.7 Rendering components `[R]`

`src/viewer/kit/`:

```ts
// hash.ts
export function hashFloats(...arrays: ArrayLike<number>[]): string;       // FNV-1a, 8 hex chars (section 4.11)
export function hashString(s: string): string;
// format.ts
export function formatQty(value: number, unit: string, sig?: number): string;   // formatQty(0.0025, "m") === "2.50 mm"
export function formatPct(fraction: number, sig?: number): string;              // formatPct(0.00445) === "0.445 %"
export function formatNum(value: number, sig?: number): string;
// glossary.ts
export type GlossaryKey = "csd" | "transfer" | "coherence" | "phase" | "density" | "welch" | "mar" | "logGain" | "leadField"
  | "mode" | "dampingRatio" | "innovation" | "relError" | "fitBack" | "identifiability" | "modelTime";
export const GLOSSARY: Readonly<Record<GlossaryKey, string>>;                   // texts in section 3.10
export function helpLine(key: GlossaryKey): HTMLElement;                         // <p class="sm-help" data-glossary="key">
```

`src/viewer/theme/`: `tokens.css` defines these CSS custom properties on `:root` (names fixed, values chosen by `[R]`): `--sm-bg --sm-surface --sm-surface-2 --sm-border --sm-text --sm-text-dim --sm-accent --sm-ok --sm-warn --sm-fail --sm-note-bg --sm-note-text --sm-font-ui --sm-font-mono --sm-radius --sm-gap`. `theme.ts` exports the same colours for canvas and WebGL:

```ts
export type SeriesRole = "reference" | "machine" | "measured" | "spm" | "pure" | "truth" | "recovered" | "start" | "aux1" | "aux2" | "aux3" | "aux4";
export interface SeriesStyle { stroke: string; width: number; dash?: number[]; points?: boolean }
export const theme: {
  series: Record<SeriesRole, SeriesStyle>;
  partKind: Record<PartKind, string>; popKind: Record<PopulationKind, string>;
  stickClass: Record<"suspension" | "intrinsic" | "extrinsic", string>;
  linkSign: { excitatory: string; inhibitory: string };
  rampSequential: readonly string[];     // at least 9 stops, light to dark
  rampDiverging: readonly string[];      // at least 9 stops, for signed table cells
  noData: string; alarm: string; selection: string; sceneBackground: string; grid: string; axis: string; text: string;
};
```

`src/viewer/scene/types.ts` (verbatim):

```ts
import type { PartKind, PopulationKind } from "../../contracts";
export interface ScenePart {
  id: string; kind: PartKind; nodes: number[];
  population?: number; link?: number; region?: number;
  stickClass?: "suspension" | "intrinsic" | "extrinsic";
  diameter?: number; length?: number; mass?: number;      // metres, metres, kg
}
export interface SceneLink { index: number; sourcePop: number; targetPop: number; kind: "self" | "intrinsic" | "extrinsic"; sign: 1 | -1 }
export interface SceneInput {
  nodes: Float32Array;                                    // [N * 3] rest positions, metres
  parts: ScenePart[];
  regions: string[];
  populations: { id: string; region: number; kind: PopulationKind }[];
  links: SceneLink[];
}
export type Motion =
  | { kind: "none" }
  | { kind: "phasor"; re: Float32Array; im: Float32Array; label: string }                         // [N * 3]
  | { kind: "frames"; data: Float32Array; count: number; label: string };                         // [count * N * 3]
export interface ColourField {
  label: string; unit: string;
  values: Float64Array;                                   // one per part, same order as SceneInput.parts; NaN = no data
  min: number; max: number; scale: "linear" | "log";
  alarmAbove?: number;                                    // parts above this get the alarm colour
}
export interface SceneProbe {
  nodes: number; parts: number; instances: Record<PartKind, number>;
  motion: string; exaggeration: number; motionScale: number;       // displayed metres per real metre
  colourLabel: string; viewHash: string; playing: boolean; frame: number; cyclesPerSecond: number;
  frameMsAvg: number; pixelRatio: number;
}
export interface SceneView {
  setInput(input: SceneInput): void;
  setMotion(motion: Motion): void;
  setColour(field: ColourField | null): void;             // null = colour by part kind
  setExaggeration(e: number): void;
  setPlayback(p: { playing: boolean; cyclesPerSecond: number }): void;
  setShow(show: { frame: boolean; signalPaths: boolean; labels: boolean }): void;
  setSelection(partId: string | null): void;
  setInteractive(on: boolean): void;                      // orbit on or off (phone: off until unlocked)
  onSelect(cb: (partId: string | null) => void): void;
  onHover(cb: (partId: string | null, clientX: number, clientY: number) => void): void;
  resetCamera(): void; resize(): void; probe(): SceneProbe; dispose(): void;
}
```

`src/viewer/scene/index.ts` exports `createSceneView(container: HTMLElement): SceneView`, `createLegend(container: HTMLElement): { set(field: ColourField | null): void }`, and the types.

`src/viewer/scene/model.ts` (pure, no WebGL; used by locked tests):

```ts
export interface Segment { part: number; a: number; b: number; radius: number }       // node indices, display radius in metres
export interface SceneModel { segments: Record<PartKind, Segment[]>; points: Record<PartKind, { part: number; node: number; size: number }[]>; signalPaths: { link: number; from: number; to: number; sign: 1 | -1 }[]; diag: number; centre: [number, number, number] }
export function buildSceneModel(input: SceneInput): SceneModel;                         // section 4.5
export function maxAmplitude(motion: Motion): number;                                   // largest node displacement, metres
export function motionScale(diag: number, motion: Motion, exaggeration: number): number;   // section 4.4
/** Phasor: phase in radians. Frames: `phase` is the frame position in [0, count). Writes rest + scale * displacement. */
export function poseNodes(rest: Float32Array, motion: Motion, phase: number, scale: number, out: Float32Array): Float32Array;
/** Column-major 4x4 that maps the unit cylinder (axis +Y, height 1, radius 1, centred) onto the segment a to b. */
export function segmentMatrix(a: ArrayLike<number>, b: ArrayLike<number>, radius: number, out: Float32Array): Float32Array;
```

`src/viewer/plots/index.ts`:

```ts
export interface PlotSeries { id: string; label: string; role: SeriesRole; y: ArrayLike<number> }
export interface LinePlotSpec {
  testid: string; title?: string; xLabel: string; yLabel: string;
  xScale?: "linear" | "log"; yScale?: "linear" | "log"; yRange?: [number, number]; height?: number; syncKey?: string;
}
export interface LinePlot {
  readonly el: HTMLElement;
  setData(x: ArrayLike<number>, series: PlotSeries[]): void;
  setSpec(patch: Partial<LinePlotSpec>): void;
  onDraw(cb: () => void): void;                           // after uPlot has drawn the data to its canvas
  resize(): void; dispose(): void;
}
export function createLinePlot(container: HTMLElement, spec: LinePlotSpec): LinePlot;
export interface GainPlot {
  readonly el: HTMLElement;
  setData(d: { labels: string[]; truth: ArrayLike<number>; recovered: ArrayLike<number>; sd?: ArrayLike<number>; start?: ArrayLike<number> }): void;
  resize(): void; dispose(): void;
}
/** True against recovered log-gains: one column per knob, markers for truth and recovered, bar of +-1 sd. */
export function createGainPlot(container: HTMLElement, spec: { testid: string; title?: string; yLabel?: string }): GainPlot;
```

Every plot root element carries `data-testid` (from the spec), `data-rev` (integer, +1 per `setData`), `data-hash` (`hashFloats` of x and every y), `data-series` (series ids joined by commas) and `data-points` (length of x). Non-finite y values are gaps. A log axis ignores values <= 0. Legend: series label with its line sample; clicking a legend entry toggles the series.

`src/viewer/table/index.ts`:

```ts
export type TableEdit =
  | { type: "gain"; cls: 0 | 1 | 2 | 3; target: number; source: number; value: number }
  | { type: "mask"; dir: "forward" | "backward"; target: number; source: number; on: boolean };
export interface TableEditor {
  setTable(table: DcmTable): void;
  setMaskEdit(on: boolean): void;
  setLimits(min: number, max: number): void;              // default -3, 3
  setHighlight(cell: { cls: number; target: number; source: number } | null): void;
  onEdit(cb: (edit: TableEdit) => void): void;
  dispose(): void;
}
export function createTableEditor(container: HTMLElement): TableEditor;
```

### 3.8 Layout `[A]`

Desktop (width >= 900 px), CSS grid, full viewport, no page scroll:

```
+--------------------------------------------------------------------------------------+
| header: title | backend chip | KPIs: error, parts, limits, latency | status           |
| NOTE (permanent, section 3.10): judged against own delay model ... gap 18.3 %         |
+--------------------------------------------------------+-----------------------------+
| 3D view (canvas)                                       | Controls (Tweakpane)        |
|   top-left: part info card     top-right: reset view   |  folders: Model, Machine,   |
|   bottom-left: legend + scale bar                      |  Sticks, Followers,         |
+--------------------------------------------------------+  Tolerance, Rig, View       |
| dock tabs: Spectra | DCM table | Compute tests |       |  buttons: reset, save, load |
|            Physical data | Build sheet                 |  (scrolls on its own)       |
| (42 % of the height; drag the top edge to resize)      |                             |
+--------------------------------------------------------+-----------------------------+
```

Control column 340 px. Folder order top to bottom: View, Model, Machine, Sticks, Followers, Tolerance, Rig (View first so the 3D options sit next to the 3D view; Tolerance and Rig start collapsed).

Narrow (width < 900 px): one column, the page scrolls. Order: sticky header (title, chips, and the note reduced to its first line plus the gap chip; a tap opens the full text), 3D view (height `min(60vw, 45vh)`, at least 240 px), dock (tab strip scrolls sideways; panel height by content), controls (full width). The 3D view starts with orbit off (`setInteractive(false)`) so a finger scrolls the page; a button `scene-touch-toggle` unlocks it. Table grids scroll sideways inside their own box. No element may make the page wider than the screen.

Header read-outs: `kpi-error` (machine against reference, transfer error as a percentage, with `helpLine("relError")` as a tooltip), `kpi-parts` ("16 masses, 68 sticks, 36 followers" from `buildSheet.totals`), `kpi-limits` (number of failed checks; click opens Physical data), `kpi-latency` ("spectra in 84 ms"), `status` ("computing ...", "ready", or the last error).

### 3.9 DOM rules for controls `[A]`

For each registry entry the adapter creates one Tweakpane binding on a proxy object holding the shown value, then patches the row (`binding.element`, class `tp-lblv`):

- row: `data-testid="ctl-<id>-row"`, `title` = help text;
- number rows: the text field `input.tp-txtv_i` gets `data-testid="ctl-<id>"`; the slider track `.tp-sldv_t` gets `data-testid="ctl-<id>-slider"`;
- select rows: `select.tp-lstv_s` gets `data-testid="ctl-<id>"`;
- toggle rows: `input.tp-ckbv_i` gets `data-testid="ctl-<id>"`;
- a help line `<div class="sm-help">` with the help text is inserted after the row (always visible; on narrow screens too);
- `int` rows use `step: 1`.

Contract for tests (must hold whatever the implementation does inside):

- number: `fill(shown value as text)` on `ctl-<id>` followed by a `change` event sets the control to that value **in shown units** (also for log rows);
- select: `selectOption(value)` on `ctl-<id>`;
- toggle: calling DOM `click()` on `ctl-<id>` toggles it;
- slider: mouse down on `ctl-<id>-slider` at a horizontal fraction, move, mouse up, sets the value at that fraction (linear in the slider's own scale);
- the control's handler updates the store **synchronously**, and `data-busy` on the app root becomes `"true"` in the same task when the change needs a recompute.

Log rows (section 4.10): the binding holds `log10(shown)`, the slider is linear in the exponent, `format` shows the real value. A capture-phase `change` listener on the row rewrites the typed text to its `log10` before Tweakpane reads it (Tweakpane reads `input.value` in its own `change` handler, which runs after an ancestor's capture listener).

Every binding `change` event calls `onControl(id, shown, ev.last)`. The controller calls `applyControl`, replaces the store state and, if `tableRequest` is set, fetches and installs the table. When the store changes from elsewhere (import, preset, reset), `pane.refresh()` updates the rows.

### 3.10 Fixed texts

The permanent note, element `data-testid="delay-note"`, in the header, never dismissible, present in every layout:

| `table.delayModel` | Heading | Body |
|---|---|---|
| `lag` | Judged against the machine's own delay model, not SPM's. | Each link carries a first-order lag (1 ms inside a region, 8 ms between regions). Gains fitted here are **not comparable** with the paper's archived SPM gains unless the recordings are refitted under this model. |
| `none` | Delays are switched off. | Machine and reference both ignore link delays. Gains fitted here are **not comparable** with the paper's archived SPM gains. |
| `pure`, `spm` | Reference set to "<model>" for comparison only. | The machine cannot realise this delay model; it still runs its own lag model. The error shown is the delay-model gap, not a build fault. Gains are **not comparable** with the paper's archived SPM gains. |

Gap chip inside the note, `data-testid="gap-value"`, attribute `data-gap` = the number or empty: "Gap to SPM's delay operator for this table: 18.3 % of the transfer, 4 to 45 Hz". While the gap stage runs: "Gap to SPM's delay operator: computing". On failure: "Gap to SPM's delay operator: not available (<reason>)". With the mock backend the chip adds "(mock data)". The Compute tests panel repeats the gap with CSD error, the gap to pure delays, the spike's numbers (18 % and 6.4 % at SPM defaults) and the sentence "SPM's operator here is this project's port of `spm_dcm_delay`; it has not been checked against SPM25 output (criterion T4)."

Glossary (`GLOSSARY`, shown with `helpLine` next to the term's first use in each panel):

| key | text |
|---|---|
| `csd` | Cross-spectrum: for each frequency, how strongly two channels move together and with what time shift. The diagonal is each channel's own power. |
| `transfer` | Transfer function: how much output you get per unit of drive at each frequency, and how late it arrives. |
| `coherence` | Coherence: 0 to 1. The share of two channels' motion at one frequency that is common to both. 1 = rigidly linked, 0 = unrelated. |
| `phase` | Phase: the time shift between two signals at one frequency, as an angle. 360 degrees is one full cycle. |
| `density` | Density per Hz, two-sided: power is spread over positive and negative frequencies, as SPM does. Halve-and-double conventions do not change any comparison here. |
| `welch` | Welch estimate: cut the record into pieces, take each piece's spectrum, average. More pieces give a smoother but blunter result. |
| `mar` | MAR estimate: fit a model that predicts each sample from the last few, then read the spectrum off that model. This is what the paper's pipeline does (order 8). |
| `logGain` | Log-gain: a link strength as a natural-log factor on its default. 0 = default, +0.69 = twice, -0.69 = half. |
| `leadField` | Lead field: the mix that turns region signals into measured channels. Here it is applied in software after the sensors. |
| `mode` | Mode: a shape in which the whole machine vibrates at one frequency if left alone. |
| `dampingRatio` | Damping ratio: 1 = returns to rest as fast as possible without overshoot; below 1 it rings. |
| `innovation` | Drive spectrum: the random shaking each region receives. The model assumes it gets weaker with frequency. |
| `relError` | Error: the size of the difference between two sets of spectra divided by the size of the reference, over 4 to 45 Hz. 0 % = identical. |
| `fitBack` | Fit back: turn the machine's gain knobs until its spectra match a target, then read the knobs. |
| `identifiability` | Identifiability: how clearly each knob shows up in the spectra. A tiny value means the data cannot pin that knob down. |
| `modelTime` | Model time: the brain model's own clock. Machine time = time scale x model time. Frequencies here are in model Hz unless marked "machine". |

### 3.11 Test ids and debug hook

App root `data-testid="app"` carries: `data-ready` (`"true"` after the first input has settled), `data-busy` (`"true"` while a live request is open or waiting), `data-lab-busy`, `data-backend` (`mock` or `real`), `data-rev` (store revision of the last settled input), `data-knobs` (number of knobs), `data-model-hash` (section 4.11), `data-measured-hash` (empty until a measurement exists), `data-error` (last error text or empty).

| Area | Test ids |
|---|---|
| Shell `[A]` | `app`, `delay-note`, `gap-value`, `backend-chip`, `kpi-error`, `kpi-parts`, `kpi-limits`, `kpi-latency`, `status`, `controls`, `dock`, `tab-<panel>`, `panel-<panel>`, `btn-reset-design`, `btn-export-session`, `btn-import-session`, `toast` |
| Controls `[A]` | `ctl-<id>`, `ctl-<id>-row`, `ctl-<id>-slider` for the 42 ids of section 3.2 |
| Scene (`[A]` makes `scene`, `scene-reset-view`, `scene-touch-toggle`, `part-info`; `[R]` makes the rest) | `scene` (carries `data-rev`, `data-view-hash`, `data-motion`, `data-playing`, `data-frame`, `data-cps`, `data-parts`, `data-nodes`), `scene-canvas`, `legend`, `legend-title`, `legend-min`, `legend-max`, `scene-scalebar`, `scene-reset-view`, `scene-touch-toggle`, `part-info` |
| Spectra panel `[A]` | `spectra-quantity`, `spectra-row`, `spectra-col` (selects), `overlay-measured`, `overlay-spm`, `overlay-pure` (checkboxes), `plot-spectra-mag`, `plot-spectra-phase`, `plot-spectra-coh`, `metric-transfer-error`, `metric-csd-error`, `btn-measure`, `measure-status` (carries `data-status` = `idle` `running` `done` `error`), `rig-readout` |
| Table (`[R]` makes `table-editor`, `cell-*`, `mask-*`; `[A]` makes the rest) | `table-editor`, `cell-A<c>-<t>-<s>` (number input; c 1 to 4, target, source, all 1-based: `cell-A2-3-4` is A{2} from 4 to 3), `btn-mask-edit`, `mask-fwd-<t>-<s>`, `mask-bwd-<t>-<s>` (checkboxes), `preset-spm-default`, `preset-planted`, `preset-random`, `table-seed`, `btn-table-export`, `file-table-import`, `file-spm-mat`, `table-message` |
| Tests panel `[L]` | `scenario-row-<id>` (carries `data-cost`, `data-status` = `idle` `queued` `running` `pass` `fail` `report` `cancelled` `error`), `scenario-run-<id>`, `scenario-progress-<id>` (`role="progressbar"`, `aria-valuenow` 0 to 100), `scenario-metrics-<id>`, `scenario-plots-<id>`, `btn-run-all`, `chk-include-long`, `btn-cancel-lab`, `gap-panel`, `fit-plant`, `fit-data` (selects), `btn-fit-run`, `fit-status` (carries `data-status` = `idle` `running` `done` `cancelled` `error`), `fit-max-error`, `plot-fit-trace`, `plot-fit-gains` |
| Physical panel `[D]` | `physical-tab-<overview|modes|sticks|followers|traces|sweep>`, `limit-list`, `limit-row-<n>` (carries `data-ok`), `mode-list`, `mode-row-<index>`, `stick-table`, `follower-table`, `trace-signal`, `trace-region`, `trace-duration`, `btn-trace-run`, `plot-trace`, `btn-sweep-run`, `plot-sweep` |
| Build panel `[D]` | `build-table`, `build-totals`, `btn-build-csv`, `btn-build-json` |

`window.__viewer` (always installed, read-only use by tests and for debugging):

```ts
interface ViewerDebug {
  backend: BackendKind;
  getState(): AppState;
  setControl(id: string, shown: number | string | boolean): void;      // same code path as the panel
  results<K extends keyof ResultsMap>(key: K): ResultsMap[K] | undefined;
  latency: { last: { rev: number; controlId: string; ms: number } | null; samples: { rev: number; controlId: string; ms: number }[] };
  scene(): SceneProbe;
  idle(): Promise<void>;                                               // resolves when data-busy is false
}
```

---

## 4. Algorithms and formulas

### 4.1 Error metric

`relFrobenius(a, b) = sqrt(sum |a_k - b_k|^2) / sqrt(sum |b_k|^2)` over all entries, complex. Shapes must be equal, else throw. `b` is the reference. Returns 0 when both are all zero, `Infinity` when only `b` is. (GRAND_PLAN section 6.)

### 4.2 Derived spectra (page side)

For a `CArr` of shape `[F, R, C]`, entry `(i, j)` at frequency `f` is at flat index `(f * R + i) * C + j`.

- `entrySeries(a, i, j)` returns `{ mag, phaseDeg }` with `mag = hypot(re, im)` and `phaseDeg = atan2(im, re) * 180 / pi` (wrapped to (-180, 180], not unwrapped).
- `coherence(csd, i, j)[f] = |S_ij|^2 / (S_ii * S_jj)` using the real parts of the diagonal; `NaN` where the denominator is <= 0.

Axis labels: x "Frequency (Hz, model time)"; CSD magnitude "Cross-spectrum magnitude (model V^2/Hz, two-sided)", log axis; transfer magnitude "Transfer magnitude (model V per unit drive)", log axis; phase "Phase (degrees)", fixed range -180 to 180; coherence "Coherence (0 to 1)", fixed range 0 to 1.

### 4.3 Unit conversions

- machine frequency = model frequency / `timeScale`; machine time = model time x `timeScale` (`units.ts` rule 3).
- displacement [m] = `metresPerVolt` x model volts (rule 4).
- `ModesView.freqHzModel = Mode.freqHz * timeScale`.
- Band top in machine Hz = `45 / timeScale`. Resonance margin of a stick = `firstResonanceHz / (45 / timeScale)`.
- Rig read-outs (`rig-readout`): samples = `round(fs * duration)`; record in machine time = `duration * timeScale` s; sensor noise as travel = `sensorNoise * metresPerVolt`.

### 4.4 Motion

Let `A = maxAmplitude(motion)`: for a phasor the largest `sqrt(|Ux|^2 + |Uy|^2 + |Uz|^2)` over nodes (complex magnitudes); for frames the largest node displacement over all frames. Let `diag` be the diagonal of the bounding box of the rest positions.

`motionScale = exaggeration * 0.04 * diag / A`, and 0 when `A` is 0 or the motion is `none`.

Pose for a phasor at phase `phi`: `p = rest + scale * (re * cos(phi) - im * sin(phi))`, which is `rest + scale * Re(U e^{i phi})`. So at `phi = 0` the offset is `scale * re`, at `phi = pi/2` it is `-scale * im`. On screen `phi = 2 pi * cyclesPerSecond * t`; the true frequency is only shown as text.

Pose for frames at position `x` in `[0, count)`: linear blend of frames `floor(x)` and `(floor(x) + 1) mod count`. On screen the whole record plays in `1 / cyclesPerSecond` x 4 seconds and loops.

The legend line under the 3D view states the truth: "Motion x 12 400 (real travel at most 2.3 um)" for harmonic and trajectory; "Mode shape, arbitrary amplitude" for modes. For harmonic the real travel is per unit drive amplitude and the text says so.

### 4.5 Scene model: how each part kind is drawn

`buildSceneModel` turns parts into cylinders along node pairs ("segments") and markers at nodes ("points"). The renderer draws one `InstancedMesh` per kind and shape and rewrites instance matrices from the posed node positions each frame. Rules depend only on `kind`, the number of nodes and optional sizes, so they hold for any contraption.

| kind | Drawn as | Size |
|---|---|---|
| `frame` | one segment per consecutive node pair; one node: a 10 mm cube | radius 3 mm |
| `mass` | a box at its node | side = `cbrt(mass / 7850)` clamped to 6 to 40 mm; 14 mm when `mass` is unknown |
| `stick` | one segment per consecutive node pair (two nodes: straight rod; more: a bent polyline, so stick bending shows when the machine gives interior nodes) | radius = `max(diameter / 2, 0.4 mm)`; 0.5 mm when unknown |
| `damper` | two nodes: a thick body segment over the first 60 % and a thin rod over the rest; one node: a short cylinder | body radius 5 mm, rod 1.5 mm |
| `follower` | a box at its **last** node, long axis along its own node pair if it has two | 16 x 10 x 10 mm |
| `sensor` | a small sphere at its first node | radius 4 mm |
| `driver` | two nodes: a segment; one node: a short cylinder | radius 8 mm |
| `lever` | one thin segment per consecutive node pair, a sphere at each interior node (the pivot) | radius 1.5 mm, sphere 3 mm |

Signal paths: for each `follower` part with a `link` index, a thin line from the node of the `mass` part whose `population` equals the link's `sourcePop` to the follower's first node, with a small cone at the follower end. Colour by `sign` (excitatory or inhibitory). Hidden by `show.signalPaths`. If no such mass exists, no line.

`segmentMatrix(a, b, r)`: translation `(a + b) / 2`; rotation taking +Y to `(b - a) / |b - a|`; scale `(r, |b - a|, r)`. A zero-length segment gives scale 0 on Y.

Colours with `setColour(null)`: masses by population kind, sticks by stick class, followers and signal paths by link sign, other kinds by `theme.partKind`. The legend lists these swatches. With a `ColourField`: part colour = sequential ramp at `(v - min) / (max - min)` (or the log of each for `scale: "log"`), `theme.noData` for `NaN`, `theme.alarm` above `alarmAbove`; the legend shows title, unit, a gradient bar, `legend-min` and `legend-max`.

Also drawn: a ground grid, a scale bar (`scene-scalebar`, a round length such as "50 mm" sized from the camera distance to the orbit target), region labels as HTML overlays at the centroid of each region's masses, a highlight on the selected part. Camera: perspective with `OrbitControls`; `resetCamera()` frames the bounding sphere; it is called when the node count changes.

Render loop: render only when something changed (motion playing, camera moved, data set). Frame governor: keep a moving average of the render time over 30 frames; above 14 ms set the pixel ratio to 1 (start value `min(devicePixelRatio, 2)`); above 20 ms render every 2nd animation frame; above 40 ms every 4th. This keeps the main thread free for worker messages on slow GPUs, phones and software WebGL.

`SceneProbe.viewHash = hashString` of: `motion` label, `exaggeration`, show flags, `colourLabel`, `hashFloats` of the instance colours, and `hashFloats` of the pose at phase 0 and at phase pi/2 (frames: first and middle frame). It does not depend on the running animation time. The scene wrapper in `[A]` mirrors the probe onto the `scene` element's data attributes after every change and once per second while playing (`data-frame`).

### 4.6 Colour fields

`colourField(by, machine, physical)`; `values[i]` belongs to `machine.parts[i]`, matched to `PartLoad` by `partId`; parts without a load get `NaN`.

| `by` | value | label | unit | scale | min, max |
|---|---|---|---|---|---|
| `kind` | returns `null` | | | | |
| `stress` | `peakStress / 1e6` | Peak stress (3 sigma) under random drive | MPa | linear | 0, largest finite value (at least 1) |
| `energy` | `0.5 * rmsForce * rmsDisplacement * 1e6` | Stored energy, approx. (0.5 x force x travel, rms) | uJ | log | smallest positive, largest |
| `displacement` | `rmsDisplacement * 1e6` | Travel (rms) under random drive | um | linear | 0, largest |

Returns `null` (kind colours) when `physical` is undefined. For `stress`, `alarmAbove` = the smallest `peakStress * stressMargin / 1e6` over parts (the allowable stress), when finite.

### 4.7 Engine pipeline, caches, flow control

Frequency grid for all judged spectra: `PAPER_FREQS_HZ` (42 bins).

Keys (strings from `stableKey`):

- `tableKey` = the whole table.
- `machineTable` = the table with `delayModel` replaced by `machineDelayModel(table.delayModel)`.
- `compileKey` = `{ dyn, noise, design }` where `dyn` = `requiredDynamics(machineTable)` reduced to `regions, populations, links, drives, readout, leadfield, knobs, delayModel` (no functions), `noise` = `{ a, b, c }` of the table, `design` = the design parameters.
- `knobKey` = `compileKey` plus the knob vector. `physKey` = `knobKey` plus `driveLevel`. `animKey` = `knobKey` plus `anim`. `gapKey` = `machineTable`.

One live run, for input `x` (stages in this order; each cached by its key; a stage is posted only when it was recomputed, except `spectra`, which is posted whenever its inputs changed):

1. **reference** (if `tableKey` changed): `ref = target.referencePlant(x.table)`; `kv = ref.getKnobs()`; `refT = ref.transfer?.(freqs)`; `refS = await ref.csd(freqs)`.
2. **compile** (if `compileKey` changed): `dyn = target.requiredDynamics(machineTable)`; `c = machine.compile(dyn, x.design)`; `plant = machine.plant(c)`.
3. **spectra** (if `knobKey` changed): `plant.setKnobs(kv)`; `mT = plant.transfer?.(freqs)`; `mS = await plant.csd(freqs)`; errors by 4.1. Post `spectra`. **No yield and no abandon before this point.**
4. **machine** (if step 2 ran): build `MachineView` (below). Post `machine`.
5. **anim** (if `animKey` changed and source is `harmonic` or `mode`): `harmonic`: `machine.harmonic(c, freqHz, driveRegion, kv)`; `mode`: `machine.modes(c, kv)` (cached by `knobKey`), index clamped. Post `anim`.
6. **physical** (if `physKey` changed): `machine.physical(c, { driveLevel, knobs: kv })`. Post `physical`.
7. **modes** (if `knobKey` changed): `machine.modes(c, kv)` if not yet done in step 5. Post `modes`.
8. **gap** (if `gapKey` changed): `lagRef = referencePlant(machineTable)`, `spmRef = referencePlant({ ...table, delayModel: "spm" })`, `pureRef` likewise; transfers and CSDs; errors with `a` = lag, `b` = spm or pure. Any throw is caught and reported in `GapView.error`. Post `gap`.

Before each of the stages 4 to 8 the engine awaits `yieldFn()` (default: a `MessageChannel` round trip, which lets queued worker messages arrive without the 4 ms timer clamp) and then checks whether a newer `live` message has arrived. If yes it posts `settled` with `superseded` and stops; the skipped stages stay invalid and run with the next input. At the end it posts `settled` with `complete`.

Why step 2 compares `compileKey` and not "did a gain change": if `rate0` in `RequiredDynamics` does not depend on the gains (the contract's reading, see Q1), a gain edit leaves `compileKey` unchanged and costs only `setKnobs` and `csd`. If a target implementation folds gains into `rate0`, the key changes and the engine recompiles. Both are correct.

Knob check (once per reference build): for each knob whose id `parseKnobId` understands, compare `kv[i]` with the table's `A[cls][target][source]`. If any differs by more than 1e-12, post `warning` with code `knob-convention` (shown in the status line). Also post `knob-count` if the machine plant's knob count differs from the reference's.

`MachineView` from a `Contraption`: `nodes` flattened to `Float32Array`; each part copied with `stickClass` (for `kind === "stick"`: if `link` is set, the kind of `dynamics.links[link]` (`self` counts as `intrinsic`), else `suspension`) and `geom` (for each `GeomKey`, the first of `hints.propAliases[key] ?? [key]` found in `props`); `populations`, `links`, `regions` from `c.dynamics`; `checks`, `buildSheet`, `params` copied. `internal` and `dynamics.spectra` are never sent.

Typed arrays are copied before posting and listed as transferables.

Client flow control (`LiveClient.submit`):

- State: `open` = the request sent last, with a flag `gotSpectra`; `waiting` = at most one input.
- `submit(x)`: if `open` exists and has not reached spectra (and has not settled or failed), store `x` in `waiting` (replacing any older one). Otherwise send `x` now and make it `open`.
- When `spectra` (or `settled`, or `error`) arrives for `open`: set the flag; if `waiting` exists, send it now.
- `busy` = an `open` request has not settled, or `waiting` exists.

Result: during a drag the display updates as fast as the compute allows, each update is complete up to spectra, and the secondary stages run when the hand stops.

Lab jobs run one at a time in arrival order. Each builds what it needs from its `LabInput` with the same steps 1 to 3 (cached by the same keys):

- `measure`: `rp = experiment.rigPlant(c, rig)`; `rp.setKnobs(kv)`; `await rp.csd(freqs)`.
- `fit`: truth table = `input.table`. Prior table = the same with all four `A` matrices' masked-in entries set to 0. Target spectra: `data: "reference"`: `await referencePlant(truth).csd(freqs)`; `data: "rig"`: `measure` on the truth table. Plant in the loop, built from the **prior** table: `reference`: `referencePlant(prior)`; `machine`: `machine.plant(compile(requiredDynamics(prior with machine delay model), design))`; `rig`: `experiment.rigPlant(thatContraption, rig)`. `start = plant.getKnobs()`. `res = await experiment.fit(plant, target, { ...spec.options, onIteration })`; each iteration is posted as `fitIteration`. `truth = referencePlant(truthTable).getKnobs()`. `sd[i] = sqrt(covariance[i * K + i])`. `maxAbsError = max |recovered - truth|`.
- `scenario`: `experiment.run(id, { seed, onProgress })`; progress is posted at most every 100 ms, plus the last one.
- `trace`: `drive = makeDrive(spec, regions)`; `machine.simulate(c, { dt: 1 / spec.fs, steps: min(round(spec.duration * spec.fs), 4000), drive, knobs: kv, recordNodes })`. Frames: keep every `stride`-th step with `stride = ceil(steps / 400)`, as `Float32Array`.
- `sweep`: `points` (at most 400) log-spaced frequencies from `fMin` to `fMax`; `plant.transfer?.(f)` and `ref.transfer?.(f)`.

Page controller rules: a store change in domain `table` or `design`, in `rig.driveLevel`, or in `view.anim.source / freqHz / driveRegion / modeIndex` submits a new `LiveInput`. Other `view` changes go straight to the scene or the panels. With `view.autoMeasure` on, a change in `table`, `design` or `rig` starts `measure` 400 ms after the last change (an open measure is not cancelled; the newest request runs next).

### 4.8 Test drive signals

`makeDrive(spec, regions)` returns one `Float64Array(steps)` per region, zero except for `spec.region`. With `dt = 1 / fs`, `a = amplitude`:

- `impulse`: sample 0 is `a / dt` (unit area times `a`).
- `step`: every sample is `a`.
- `sine`: `a * sin(2 pi freqHz k dt)`.
- `noise`: `a * sqrt(fs) * g_k`, `g_k` standard normal from `mulberry32(seed)` with Box-Muller. This has two-sided density `a^2` per Hz (`units.ts` rule 6). The panel labels it "white noise (flat; the model's own drive falls with frequency)".

### 4.9 Mock backend

A toy with the right shapes and a response to every control. It is **not** the SPM model and says "mock" on screen. Constants: `F0(r) = 7 + 2.5 r` Hz, `ZETA = 0.3`, `KAPPA = 0.35`, `D_EXT = 0.008` s, `D_INT = 0.001` s, `TAU = { ss: 0.002, sp: 0.002, ii: 0.016, dp: 0.028 }` s, kind factors `PHI = { ss: 0.6, sp: 1.0, ii: 0.4, dp: 0.8 }`, follower gain `G = 2`.

**Toy transfer** (shared by mock target and mock machine, one function `toyTransfer(spec, freqs)`):

- Resonator of region `r`: `H_r(f) = 1 / (1 - (f / f_r)^2 + 2 i z_r f / f_r)`.
- Coupling from region `s` to region `t`: `C_ts(f) = KAPPA * sum over links (coef * exp(knob) * Del(f, delay))`, with `coef` = +0.6 (class A1), +0.4 (A2), -0.7 (A3), -0.3 (A4).
- `Del`: `none`: 1; `lag`: `1 / (1 + w)`; `pure`: `exp(-w)`; `spm`: `(1 - 0.25 w) / (1 + w + 0.5 w^2)`; with `w = 2 pi i f delay`.
- Source transfer, first order in the coupling: `X_ts = delta_ts H_t + H_t C_ts H_s`. Output transfer `T = L X`, shape `[F, M, n]`.
- Spectra as `spike.py` `spectra()`: `Gu_r = exp(a[r][0]) f^(-exp(a[r][1]))`, `Gn = exp(b[0] - 2) f^(-exp(b[1]))`, `Gs_m = exp(c[m][0] - 2) f^(-exp(c[m][1]))`. CSD by `units.ts` rule 6.

Numbers from a numpy run of these formulas (4 regions, H1, gains 0, `L = 10 I`): signal share of the CSD 0.999; `lag` against `none` 0.214, against `pure` 0.064, against `spm` 0.107.

**Mock target**

- `defaultTable({ regions = 4, preset = "H1", delayModel = "lag" })`: masks: `H1` (4 regions only, else `RangeError`): forward `[3][0]`, `[3][1]`, `[2][3]`; `chain`: forward `[s + 1][s]`; `hub`: forward `[0][s]` for `s >= 1`; `full`: all off-diagonal. Backward mask = transpose of forward. `A` = four `n x n` zero matrices, `G` zeros `[n][4]`, `T` zeros `[4]`, `S` 0, `D` zeros, `a` `[0, 0]` per region, `b` `[0, 0]`, `c` `[0, 0]` per mode, `J` `[0,0,1,0,0,0,0,0]` per region, `L = 10 I` (`M = n`), `regions` = `"R1"` ... (for H1: `"Occipital", "Auditory", "Medial temporal", "Precuneus"`).
- `knobsOf(table)`: order class 0 to 3, target, source; masked and off-diagonal only. `id = "A" + (c+1) + "[" + (t+1) + "<-" + (s+1) + "]"`, `label = "A{" + (c+1) + "} " + (s+1) + "->" + (t+1)`, `priorMean 0`, `priorVar 1/16`, `min -2`, `max 2`.
- `referencePlant(table)`: `name "mock reference (<delayModel>)"`, `outputs = L.length`, initial knobs = the table's `A` entries (absolute log-gains), `f_r = F0(r) * exp(-T[1])`, `z_r = ZETA`, link delay `D_EXT * exp(D[t][s])`. `transfer` present.
- `requiredDynamics(table)`: `RangeError` for `spm`. Populations in order `4 r + k`, `k` over `ss, sp, ii, dp`, `id "r<r+1>.<kind>"`, `tau = TAU[kind] * exp(T[k])`. Links per region: 4 `self` (`rate0 -800`, delay 0), 6 `intrinsic` with delay `D_INT * exp(D[r][r])`: `ss<-ii -1600`, `ss<-sp -800`, `sp<-ss +800`, `ii<-ss +800`, `ii<-dp +400`, `dp<-ii -400`. One `extrinsic` link per knob, delay `D_EXT * exp(D[t][s])`, `knob` = its index: A1 `ss(t)<-sp(s) +33.3`, A2 `dp(t)<-sp(s) +16.7`, A3 `sp(t)<-dp(s) -33.3`, A4 `ii(t)<-dp(s) -16.7`. Drives: region `r` into its `ss`, gain 512. Readout: region `r` from its `sp`, weight 1. `leadfield = table.L`. `spectra` = the three functions above.
- `loadSpmMat`: throws `Error("The mock backend cannot read SPM .mat files.")`.

**Mock machine**

- `materials`: `steel` (E 200e9, rho 7850, yield 400e6, loss 0.001), `aluminium` (69e9, 2700, 240e6, 0.002), `cfrp` (130e9, 1600, 600e6, 0.005).
- `defaultParams()`: `variant "full"`, `isolation 1`, `timeScale 1`, `metresPerVolt 1e-4`, `mass 0.02`, `stick { diameter 1e-3, length 0.1, material "steel" }`, `stickDiameterScale { suspension 1, intrinsic 0.6, extrinsic 0.6 }`, `followerBandwidthHz 2000`, `gravity true`, `tolerance { 0, 0, 0, seed 1 }`, `idealised false`.
- Per stick class `c`: `d_c = diameter * scale_c`, `I_c = pi d_c^4 / 64`, `k_c = 3 E I_c / L^3` (cantilever, GRAND_PLAN section 3), `f1_c = (4.730^2 / (2 pi L^2)) (d_c / 4) sqrt(E / rho)` (first bending mode of a clamped-clamped round rod; machine Hz).
- `plant(c)`: `name "mock machine"`, knobs start at the prior means (zeros), `transfer` present. Its toy spec is read from `c.dynamics` (class of an extrinsic link from the kinds of its two populations; region resonance `F0(r) * 0.002 / tau_sp`), then changed by the design:
  - not idealised: `f_r` times `sqrt(1 + 4 (diameterPct/100) z1_r - (massPct/100) z2_r + (gravity ? 0.002 : 0))`; `z_r` times `(1 + (damperPct/100) z3_r)`; `z1, z2, z3` standard normal per region from `mulberry32(tolerance.seed)`; every link's `Del` times `1 / (1 + i (f / timeScale) / followerBandwidthHz)` when finite; the whole transfer times `1 / (1 - (f / f1)^2 + 0.02 i f / f1)` with `f1 = timeScale * min over classes of f1_c`;
  - `variant "reduced"`: `f_r` times 0.97, `z_r` times 1.15;
  - isolation `q`: `C = q C + (1 - q) P`, `P_ts = (|C0_ts| + |C0_st|) / 2` with `C0` the coupling at `Del = 1` and current knobs; `f_r` times `sqrt(1 + 0.3 (1 - q) sum_s P_rs)`.
  - idealised and isolation 1: no change at all, so the machine equals the `lag` (or `none`) reference to rounding.
- Numbers from the numpy run at defaults: transfer error against the `lag` reference 0.0045; isolation 0.99: 0.007; 0.9: 0.072; 0.5: 0.35; 0: 0.69; diameter 0.5 mm: 0.013; bandwidth 50 Hz: 0.083; diameter scatter 1 %: 0.02 to 0.09; reduced: 0.16.
- Geometry (metres, y up). Region `r` of `n` at angle `th = 2 pi r / n` on a circle of radius `0.12 + 0.03 n`; centre `c_r`, radial unit `e_r`, tangential `e_t`. Population heights: `dp 0.05, ii 0.12, ss 0.19, sp 0.26`. Mass node `p = c_r + y`. Masses move along `e_r`.
  - `mass` part `m.<popId>`: node `[p]`, `population`, `region`, props `{ mass }`.
  - two `stick` parts `sus.<popId>.a/b`: nodes `[p +- L e_t, midpoint, p]`, `population`, props `{ diameter, length, stiffness: k_susp / 2 }` (three nodes, so stick bending can be shown).
  - `damper` `dmp.<popId>`: nodes `[p, p - 0.03 e_r]`, props `{ damping }`.
  - `sensor` `sen.<popId>`: node `[p + 0.025 e_r]`.
  - `driver` `drv.<region>`: nodes `[p_ss - 0.045 e_r, p_ss]`, `region`.
  - per non-self link `j` with target `t`, source `s`: `follower` `fol.<j>`: node `[q]`, `q = p_t + 0.05 e_r + 0.015 i e_t` (intrinsic, `i` = running number among links into `t`) or `q = p_t - 0.05 e_r + 0.012 i y` (extrinsic), `link: j`, props `{ gain: G * sign(rate0) }`; `stick` `lnk.<j>`: nodes `[q, midpoint, p_t]`, `link: j`, props `{ diameter, length, stiffness: k_c }`; when `isolation < 1` also a `lever` `lev.<j>`: nodes `[p_s, midpoint of p_s and q raised by 0.02, q]`.
  - `frame`: per region two posts `[anchor at y = 0, anchor at y = 0.31]` at `c_r +- L e_t`; one ring through all post feet, closed.
  - `variant "reduced"`: one mass per region at height 0.15, no intrinsic links or sticks; extrinsic links as above.
  - Counts at defaults (4 regions, H1, full): 16 masses, 68 sticks (32 suspension, 24 intrinsic, 12 extrinsic), 16 dampers, 36 followers, 16 sensors, 4 drivers, 9 frame parts.
- Per population `p` (kind `k`, region `r`): `w_p = (1 / tau_p) / timeScale` rad/s (the unit is a critically damped mass on a spring with natural frequency `1 / tau`), `k_need = m w_p^2`, `c_p = 2 m w_p`, `k_susp = k_need - (number of intrinsic link sticks on p) k_int - (number of extrinsic) k_ext`.
- `physical(c, { driveLevel, knobs })`: `v_r = sqrt(2 driveLevel sum_f (X diag(Gu) X^H)_rr * 1 Hz)` over the 42 bins; travel `x_p = metresPerVolt * PHI[k] * v_r`; `w_c = 2 pi 10 / timeScale`. One `PartLoad` per mass, stick, damper, follower, driver (none for sensor, frame, lever):
  - mass: `rmsDisplacement x_p`, `rmsForce m w_p^2 x_p`, `peakStress 0`, margins `Infinity`, `firstResonanceHz Infinity`, `powerW 0`.
  - suspension stick: `x_p`; force `|k_susp| x_p / 2`; `peakStress = 3 * 3 E d x_p / (2 L^2)` (root stress of a cantilever with tip deflection `x`, at 3 sigma); `stressMargin = yield / peakStress`; `bucklingMargin = gravity ? (pi^2 E I / L^2) / (m g / 2) : Infinity`; `firstResonanceHz f1_suspension`.
  - link stick (target `p`, source `q`): deflection `dl = sqrt((G x_q)^2 + x_p^2)`; force `k_c dl`; stress and margin as above with `dl`; buckling `Infinity`; `f1_c`.
  - damper: `x_p`; force `c_p w_c x_p`; `powerW c_p (w_c x_p)^2`.
  - follower: `rmsDisplacement G x_q`, `rmsForce k_c dl`, `powerW = rmsForce * w_c * G x_q`.
  - driver: `rmsForce = m * metresPerVolt * 512 / (tau_ss timeScale^2) * sqrt(driveLevel)`, `rmsDisplacement x_ss`, `powerW = rmsForce * w_c * x_ss`.
- `checks`: `stick-resonance` per class (value `f1_c`, limit `5 * 45 / timeScale`, unit `Hz`, ok when value >= limit); `stress` (smallest margin, limit 2, unit `x`, ok >=); `buckling` (smallest margin, limit 3, ok >=); `travel` (largest `3 x_p` at drive level 1, limit `1e-3`, unit `m`, ok <=); `negative-stiffness`: one failed check per population with `k_susp < 0` (`partId` its first suspension stick, value `k_susp`, limit 0, unit `N/m`), or one passed check with the smallest `k_susp`; `follower-bandwidth` (value the bandwidth, limit `160 / timeScale`, unit `Hz`, ok >=). At defaults every check passes (numpy run: smallest `k_susp` 14.1 N/m on region 4 `dp`, travel 0.91 mm against 1 mm, smallest stress margin 11, buckling margin 99, lowest stick resonance 270 Hz against 225 Hz). Raising `stick-scale-intrinsic` to 1 makes `negative-stiffness` fail; that is intended, it is the spike's finding.
- `buildSheet`: one row per distinct (kind, size) group with `quantity`; `totals` = the part counts.
- `modes(c, knobs)`: one `population` mode per population (`freqHz = 1 / (2 pi tau_p timeScale)`, `zeta 1`, shape: its mass node 1 along `e_r`, its suspension midpoints 0.5 along `e_r`); one `parasitic` mode per stick class present (`freqHz f1_c`, `zeta = lossFactor / 2`, shape: the midpoints of that class's sticks +-1 along y, alternating). Sorted by frequency.
- `harmonic(c, f, driveRegion, knobs)`: with `X` the toy source transfer column of `driveRegion` at `f`: mass node of `p`: `metresPerVolt * PHI[k] * X_r` along `e_r`; suspension midpoints: half of that; follower node of a link: `G *` its source mass's value, along the target's `e_r`; link stick midpoint: mean of its two ends; all else 0.
- `simulate`: per region one state pair; `a = w_r^2 (u_r + sum_s W_rs x_s - x_r) - 2 z_r w_r v_r` with `w_r = 2 pi f_r`, `W` the coupling at `Del = 1`; semi-implicit Euler (`v += a h; x += v h`) with `h = dt / ceil(dt * max(w_r) / 0.1)`. `readout[r][k] = x_r`. `nodeDisp` when asked: the `harmonic` rule with the real `x_r` in place of `X_r`.

**Mock experiment**

- `defaultRig()`: `{ fs 250, duration 60, sensorNoise 1e-3, driveLevel 1, estimator "welch", marOrder 8, seed 1 }`.
- `rigPlant(c, rig)`: `name "mock rig"`, no `transfer`. `csd`: the mock machine's CSD; averages `K = max(1, floor(duration / 2))`; each upper-triangle entry times `1 + (g1 + i g2) / sqrt(2K)`, each diagonal entry times `1 + g / sqrt(K)` (seeded by `rig.seed`, drawn in order f, i, j), lower triangle by conjugation; `sensorNoise^2 / fs` added to the diagonal; for `mar`, a moving average along frequency of half-width `max(1, round(16 / marOrder))` bins. Waits `delayScale * min(1500, 20 + 5 * duration)` ms.
- `estimateCsd`: direct Hann-windowed Fourier sum at the requested frequencies, one segment, scaled by `units.ts` rule 6.
- `fit(plant, target, opts)`: the mock remembers, in a `WeakMap`, the knob vector that produced each `Csd` object its plants returned; `truth` = that vector for `target`, else the prior means. `N = min(opts.maxIterations ?? 12, 12)` iterations; `knobs_i = truth + (start - truth) 0.5^i`; final `recovered = truth + s g_j` with `s = 0.002` (0.02 when the plant's name contains "rig"), seed 7; `cost_i = 1 + 1e4 sum (knobs_i - truth)^2`; calls `onIteration`; waits `delayScale * 60` ms per iteration; leaves the plant at the solution; `covariance = s^2 I`; `residual` by 4.1; `evaluations = N (K + 1)`; `converged true`; `logEvidence = -cost_N`.
- `scenarios` and `run`:

| id | cost | behaviour |
|---|---|---|
| `mock-instant` | instant | one judged metric `transfer-error` 0.0045 `<= 0.01`; series `csd.reference`, `csd.machine` (x = 4..45); `pass true` |
| `mock-fit` | seconds | 10 progress steps of `delayScale * 150` ms; metrics `planted-low` 0.336 `>= 0.288`, `planted-high` 0.336 `<= 0.388`; series `gains.true`, `gains.recovered` (x = 1..12), `trace.cost`; `pass true` |
| `mock-long` | minutes | 200 progress steps of `delayScale * 100` ms; `pass true` |
| `mock-fail` | instant | metric `passive-error` 0.69 `<= 0.01`, `pass false` on the metric and the report |
| `mock-report` | instant | metric `reduced-error` 0.16, no threshold; report `pass null` |

  Unknown id: the promise rejects. Every report has `notes: ["mock data"]`.

### 4.10 Logarithmic rows

Shown value `v`, exponent `e = log10(v)`, slider linear in `e` over `[log10(min), log10(max)]`. `format(e)` shows `formatNum(10^e)`. Typed text `s`: `v = Number(s)`; if `v > 0` the text handed to Tweakpane is `String(log10(v))`; if `v <= 0` or not a number it is `String(log10(min))`. With `zeroAtMin`, exponent `log10(min)` means shown value 0 (text "0 (off)").

### 4.11 Hashes

`hashFloats`: 32-bit FNV-1a (offset `0x811c9dc5`, prime `0x01000193`, `Math.imul`) over the little-endian bytes of each array converted to `Float64Array`, arrays in order; 8 lower-case hex characters. `hashString`: the same over UTF-16 code units.

`data-model-hash` = `hashString` of the joined hashes of the latest `spectra` (reference and machine arrays, `error`), `machine` (`nodes`, `stableKey` of parts, checks, build sheet), `physical` (`stableKey` of loads) and `modes`. `data-measured-hash` = `hashFloats` of the measured CSD.

### 4.12 Table presets and files

- `spm-default`: every masked-in, off-diagonal entry of the four `A` matrices becomes 0; entries outside the mask are left as they are.
- `planted`: `spm-default`, then `A[1][2][3] = 0.338` (A{2}, target 3, source 4, as in the paper and `spike.py`). Only when `plantedAvailable`.
- `random`: `spm-default`, then each cell of `knobCells(table)` in order gets `clamp(0.25 g, -1, 1)`, `g` standard normal from `mulberry32(seed)` with Box-Muller (the spike used sigma 0.25).
- `toggleMask(..., on = true)` sets the two classes' entries at that cell to 0; `on = false` leaves the values. Diagonal cells cannot be toggled. After a mask edit `maskPreset = "custom"`; after a gain edit `gainPreset = "custom"`.
- Table file: `{ "format": "stick-sim/dcm-table", "version": 1, "table": DcmTable }`. Import also accepts a bare `DcmTable`. `validateTable` checks: `regions` length `n` in 2..8; `mask.forward`, `mask.backward`, each `A[k]`, `D` are `n x n`; `A` has 4 matrices; `G` is `[n][4]`; `T` has 4; `a` is `[n][2]`; `b` has 2; `L` is `[M][n]` with `M >= 1`; `c` is `[M][2]`; `J` is `[n][8]`; `delayModel` is one of the four; every number is finite. Each failure adds one readable message.
- Session file: `{ "format": "stick-sim/session", "version": 1, "state": AppState }`.
- The state is also saved to `localStorage` key `stick-sim/session/v1` 500 ms after the last change and restored at start; `?reset` in the URL ignores and clears it.

### 4.13 Build-sheet export

CSV: header `part_id,kind,description,quantity` followed by the union of all `props` keys in alphabetical order; one line per `BuildSheet.rows` entry; fields with a comma, quote or line break are quoted, quotes doubled (RFC 4180); numbers with `String(n)`; line ends `\r\n`. Exported from `src/viewer/panels/build/csv.ts` as `buildSheetCsv(sheet: BuildSheet): string`.

JSON: `{ "format": "stick-sim/build-sheet", "version": 1, "design": DesignParams, "table": DcmTable, "buildSheet": BuildSheet, "checks": LimitCheck[], "note": "Sized for the machine's own lag delay model. Not comparable with SPM gains." }`.

### 4.14 Report rendering

A `Report` is drawn as: title, verdict chip (`pass true` "PASS", `false` "FAIL", `null` "REPORT ONLY"), run time, a metric table (label, value with unit, threshold as "<= 0.01", verdict per metric or "reported"), plots, notes.

Plots from `Report.series`: each series goes to a plot group. Group and labels come from `src/viewer/real/hints.ts` `[L]`: `export const SERIES_HINTS: { match: RegExp; group: string; xLabel: string; yLabel: string; yScale?: "linear" | "log"; role?: SeriesRole; plot?: "line" | "gains" }[]`, first match wins. Without a match: group = the id up to its last `.`, `:` or `/` (the whole id if none); x label "Frequency (Hz, model time)" if `x` is ascending, has at least 10 points and lies within 1 to 100, else "x"; y label = the series label; linear axis; roles `aux1` to `aux4` in turn. A group with `plot: "gains"` and series matching "true" and "recovered" is drawn with `createGainPlot`. `[L]` writes the hints after reading the real scenarios; the mock's ids (`csd.*`, `gains.*`, `trace.*`) are covered by default hints.

### 4.15 Latency meter (V2)

```ts
export class LatencyMeter {
  mark(rev: number, controlId: string, t0: number): void;       // called in the control handler, after the store update
  drawn(rev: number, t1: number): void;                         // called when spectra of input revision `rev` are on the canvas
  readonly last: { rev: number; controlId: string; ms: number } | null;
  readonly samples: { rev: number; controlId: string; ms: number }[];   // newest last, at most 50
}
```

`drawn(rev, t1)`: among the open marks with `mark.rev <= rev`, the one with the largest `rev` produces a sample `ms = t1 - t0`; all marks with `rev <= rev` are removed. `t0` and `t1` are `performance.now()`. The controller calls `mark(store.rev, id, now)` for every registry control change; the table panel does the same for a gain edit, with the cell's test id (for example `cell-A2-3-4`) as `controlId`. The spectra panel calls `drawn(spectra.rev, now)` inside `LinePlot.onDraw` of the magnitude plot (or the coherence plot when that is shown). So the number covers: store update, message to the worker, reference, compile, spectra, message back, plot data and canvas draw.

---

## 5. Work packages

Two stages. Stage 1: `viewer-app` and `viewer-render`, in parallel, no dependency on any other review unit. Stage 2: `viewer-lab` and `viewer-data`, in parallel, after both stage-1 packages and after review unit `experiment`.

Rules for all four:

- Stay inside your owned paths. `viewer-app` imports from `viewer-render` by the signatures of section 3.7; do not create files in another package's directory. If the other package's files are not there yet when you finish, say so in your report; the integrator joins them.
- Unit tests beside the code as `*.test.ts` (vitest, Node, no DOM). DOM and WebGL behaviour is tested with Playwright.
- Check only your own paths while other units are in flux: `npx eslint src/viewer e2e`, `npx tsc --noEmit 2>&1 | grep -E "^(src/viewer|e2e)/"` (must print nothing for your files), `npx vitest run src/viewer`.
- Browser runs during development: `SIM_DEV=1 SIM_PORT=<port> npx playwright test --project=e2e e2e/<your dir>` uses the Vite dev server (no whole-repo type check). Ports: `viewer-app` 4174, `viewer-render` 4175, `viewer-lab` 4176, `viewer-data` 4177.
- Never commit; the gate agent commits.

### 5.1 `viewer-app` (stage 1)

Owns: `src/viewer/main.ts`, `src/viewer/app/`, `src/viewer/controls/`, `src/viewer/state/`, `src/viewer/worker/`, `src/viewer/mock/`, `src/viewer/panels/spectra/`, `src/viewer/panels/table/`, `playwright.config.ts`, `e2e/shell/`.

Depends on: nothing (`after: []`, `needs: []`). Uses `viewer-render` by signature.

Delivers:

1. State: types, store, defaults, table operations, session (3.1, 4.12).
2. Control registry, `applyControl`, Tweakpane adapter with test ids, help lines and log rows (3.2, 3.9, 4.10).
3. Protocol, engine, worker script, transports, clients, backend loader (3.3, 3.4, 4.7, 4.8).
4. Mock backend (4.9).
5. Shell: layout for wide and narrow screens, header with the permanent note and KPIs, dock with panel discovery, controller, results store, colour fields, latency meter, debug hook, scene wrapper with part info card and touch toggle, session save and load, reset (3.6, 3.8, 3.10, 3.11).
6. Spectra panel: quantity, row and column selects, overlays (measured, SPM, pure), magnitude and phase plots or the coherence plot, error read-outs, Measure button with status, rig read-outs, glossary lines for `csd`, `transfer`, `coherence`, `phase`, `density`, `relError`, `welch`, `mar`. Series: `reference` (label "Reference (<model>)"), `machine` ("Machine, exact"), `measured` ("Rig measurement"), `spm`, `pure`. Stale results are dimmed.
7. Table panel: the editor from `viewer-render`, presets, seed, mask-edit switch, JSON export and import, SPM `.mat` import (through `loadSpm`; shows the error text of the mock), a read-only summary of the other table fields, glossary lines `logGain`, `leadField`.
8. `playwright.config.ts` exactly as below.
9. `e2e/shell/*.spec.ts` against `?backend=mock`: app loads with no console error; a slider drag changes `data-model-hash`; a table edit changes the spectra plot hash; screenshots at 1440 x 900 and 390 x 844.

```ts
// playwright.config.ts
import { defineConfig } from "@playwright/test";

const PORT = Number(process.env.SIM_PORT ?? 4173);
const DEV = process.env.SIM_DEV === "1";

export default defineConfig({
  outputDir: "e2e/.results",
  timeout: 120_000,
  workers: 1,
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1440, height: 900 },
    launchOptions: { args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"] },
  },
  projects: [
    { name: "acceptance", testDir: "tests/acceptance/viewer", testMatch: "**/*.spec.ts" },
    { name: "e2e", testDir: "e2e", testMatch: "**/*.spec.ts" },
  ],
  webServer: {
    command: DEV ? `npx vite --port ${PORT} --strictPort` : `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
```

Use the **frontend-design** skill before writing the shell's CSS (layout, header, note, dock, Tweakpane theme through its `--tp-*` variables). Use only the token names of section 3.7 for colours and fonts.

Done when: unit tests cover store, `applyControl` for every control, table operations, session round trip, engine stage order and cache behaviour, client flow control, every mock function; the vitest acceptance tests VA1 to VA11, VA14 pass; with `viewer-render` present the app runs on the mock, every control of section 3.2 works, and `e2e/shell` passes.

### 5.2 `viewer-render` (stage 1)

Owns: `src/viewer/theme/`, `src/viewer/kit/`, `src/viewer/scene/`, `src/viewer/plots/`, `src/viewer/table/`, `src/viewer/demo/`, `e2e/components/`.

Depends on: nothing (`after: []`, `needs: []`). Imports only `src/contracts`, `three`, `uplot`.

Delivers:

1. `theme/` and `kit/` (3.7, 3.10, 4.11).
2. Scene: pure model (`scene/model.ts`), WebGL view with instanced parts, motion, colour fields, legend, selection and hover picking, labels, scale bar, frame governor, probe (3.7, 4.4, 4.5).
3. Plots: `createLinePlot` (uPlot; axis labels with units, legend, cursor read-out, optional cursor sync by `syncKey`, log and linear axes, resize, data attributes) and `createGainPlot`.
4. Table editor: four grids titled "A{1} forward, sp to ss", "A{2} forward, sp to dp", "A{3} backward, dp to sp", "A{4} backward, dp to ii"; rows = target, columns = source, headed by region number and name; cell `input type="number"` with `step 0.01`, test id `cell-A<c>-<t>-<s>`; cells outside the mask and diagonal cells are disabled, greyed and show an en dash; cell background from `theme.rampDiverging` by value; an edit is committed on `change` and clamped to the limits; in mask-edit mode two extra grids "Forward links" and "Backward links" of checkboxes (`mask-fwd-<t>-<s>`, `mask-bwd-<t>-<s>`, diagonal disabled) appear above; grids scroll sideways on narrow screens. Root `data-testid="table-editor"`.
5. Demo page `demo/demo.ts`, exported `startDemo(root: HTMLElement): void`: a small hand-made fixture (two regions, eight masses, about 30 parts, a phasor motion, a colour field, spectra-like series, a 4-region table) showing every component. Reached at `/?demo`.
6. `e2e/components/*.spec.ts` on `/?demo`: screenshots of scene, plots, table editor at 1440 and 390 width; an edit event fires; no console error.

Use the **frontend-design** skill for tokens, type, legend and table editor. Use the **dataviz** skill before any plot code and before choosing series styles and colour ramps; run its palette validator on `theme.series`, `rampSequential` and `rampDiverging`. One theme only; text contrast at least 4.5 to 1.

Done when: unit tests cover `model.ts`, `hash.ts`, `format.ts`; acceptance tests VA12, VA13 (with `viewer-app`), VA16 pass; the demo renders under software WebGL; `e2e/components` passes.

### 5.3 `viewer-lab` (stage 2)

Owns: `src/viewer/real/`, `src/viewer/panels/tests/`, `e2e/lab/`.

Depends on: `after: ["viewer-app", "viewer-render"]`, `needs: ["experiment"]`.

Delivers:

1. `real/backend.ts`: `realBackend()` from the three real `index.ts` exports (read them for the export names). `hints.propAliases` if the real part property names differ from `diameter, length, mass, stiffness, damping, gain`.
2. Verification that the real categories load and run **inside a Web Worker** in the built app (no Node-only import in their `index.ts` graph). If they do not, report it as a blocking finding against that category; do not move compute to the page.
3. A check of the assumptions in section 7 (Q1 to Q6) against the real code, each reported as holds or does not hold, with the fix made in `real/` where possible.
4. Measured timings at defaults in Chromium (reference, compile, spectra, knob-only path, physical, modes, gap) written into the package report. If spectra exceed the V2 budget, report the number; change nothing to hide it.
5. `real/hints.ts`: `SERIES_HINTS` for the real scenarios' series (4.14).
6. Tests panel: scenario list (title, description, cost badge, Run, progress bar with note, status), "Run all" (skips `minutes` scenarios unless `chk-include-long`), Cancel, report view (4.14), a line "Scenarios run at fixed built-in conditions, not at the sliders" (K14); the gap block (3.10); "Fit back on the current design": selects `fit-plant` (reference, machine exact, machine on the rig) and `fit-data` (reference spectra, rig measurement), Run, live fit trace (`plot-fit-trace`: cost against iteration, log axis, x "Iteration", y "Cost"), `plot-fit-gains` (true against recovered with +-1 sd), `fit-max-error`, evaluations ("measurement runs on hardware"), converged, residual; glossary lines `fitBack`, `identifiability`, `logGain`, `relError`.
7. `e2e/lab/*.spec.ts`: on the mock: run, progress, cancel, fail and report-only verdicts, live fit; on the real backend: the cheapest scenario completes.

Use the **dataviz** skill for the report plots, the gains plot use and the verdict chips.

Done when: `/` runs on the real backend (`data-backend="real"`), `/?backend=mock` still works; acceptance specs VP1 to VP5, VP8 to VP10 pass or their measured failure is reported with numbers; `e2e/lab` passes.

Minimal corrective edits to stage-1 files are allowed only to this package, only for defects found while wiring the real categories, and each must be listed in the report. `viewer-data` does not edit stage-1 files.

### 5.4 `viewer-data` (stage 2)

Owns: `src/viewer/panels/physical/`, `src/viewer/panels/build/`, `e2e/journey/`.

Depends on: `after: ["viewer-app", "viewer-render"]`, `needs: ["experiment"]`. Develops against `/?backend=mock`; the same code must run on the real backend.

Delivers the Physical data panel with sub-tabs:

1. Overview: KPI tiles (parts count; stiffest and softest stick in N/m; thickest and thinnest stick in mm; largest travel; smallest stress, buckling and resonance margins; total follower power; band top in machine Hz), then the limit list: failed checks first, each with id, part, value, limit, unit, message; clicking a row selects the part in 3D.
2. Modes: table of index, frequency (machine Hz), model-equivalent frequency, damping ratio, kind; population and parasitic modes marked differently; clicking a row sets `view.anim.source = "mode"` and `view.anim.modeIndex`; glossary `mode`, `dampingRatio`, `modelTime`.
3. Sticks: one row per stick part: id, class, diameter, length, stiffness, rms deflection, rms force, peak stress, stress margin, buckling margin, first resonance (machine Hz), resonance margin (4.3); sortable; margins as in-cell bars with the limit marked; rows below a limit flagged; click selects the part.
4. Followers: one row per follower: link (source to target, class), gain, stroke (rms), force (rms), mean power; totals; the same for drivers.
5. Time traces: signal, region, duration controls and Run; plot of region read-outs against time (x "Time (s, model)"; left axis "Region signal (model V)"; a second scale "Equivalent travel (um)" = value x `metresPerVolt` x 1e6; a line stating machine time = model time x time scale); with `recordNodes` the result also feeds the 3D view as the `trajectory` motion (when `anim-source` is `trajectory` and no trace exists, run the default trace: impulse on region 1, 0.5 s, `fs = rig.fs`).
6. Sweep ("Transfer functions"): Run; plot of `|T|` for the selected output and input against frequency on log axes from 1 Hz to 20 x the band top, machine and reference, with a second frequency scale in machine Hz; glossary `transfer`. This is where stick resonances above the band show.

And the Build sheet panel: the build-sheet table, totals, CSV and JSON download (4.13), a print style sheet.

And `e2e/journey/*.spec.ts`: a full user journey on the real backend with screenshots of every panel at 1440 x 900 and of the whole page at 390 x 844; downloads checked.

Use the **dataviz** skill for KPI tiles, in-cell bars and the two plots.

Done when: unit tests cover `buildSheetCsv` and the pure row builders; acceptance tests VA15, VP6, VP7 pass; `e2e/journey` passes on the real backend.

---

## 6. Acceptance test specifications

Location `tests/acceptance/viewer/`. Two kinds (K9):

- `*.test.ts`: vitest, Node. May import any module path named in section 3 directly. Use `createMockBackend({ delayScale: 0 })`.
- `*.spec.ts`: Playwright, project `acceptance`. Drive the app only through `data-testid` and `window.__viewer`. Default URL `/` (real backend at the gate); `/?backend=mock&reset` where stated. Every page load adds `reset` to the query.

Helper file `tests/acceptance/viewer/helpers.ts` (written by the test author, used by all specs):

- `openApp(page, query = "")`: go to `/?reset&` + query; wait for `app[data-ready="true"][data-busy="false"]` (timeout 90 s); returns the collected console errors array (listeners for `console` messages of type `error` and for `pageerror`, attached before navigation).
- `waitIdle(page)`: wait for `app[data-busy="false"]`.
- `setNumber(page, id, shown)`: `fill(String(shown))` on `ctl-<id>`, then `dispatchEvent("change")`.
- `setSelect(page, id, value)`: `selectOption`. `setToggle(page, id, on)`: evaluate `el.checked !== on && el.click()`.
- `dragSlider(page, id, fraction)`: bounding box of `ctl-<id>-slider`; mouse down at 30 % (or 70 % if the target fraction is within 5 % of 30 %), move to `fraction` in 8 steps, mouse up.
- `attr(page, testid, name)`, `modelHash(page)`, `viewHash(page)` (`scene[data-view-hash]`), `measuredHash(page)`.
- `expectChanged(read, action)`: read, act, then `expect.poll(read)` to differ from the first value (timeout 60 s).

### 6.1 Vitest (Node)

| id | criterion | builds | asserts |
|---|---|---|---|
| VA1 | V1 | `CONTROLS` | The id list equals the 42 ids of section 3.2 exactly, in order; ids unique; every `help` is 20 to 140 characters; every `path` resolves to a defined value in `defaultState(await mock defaults)`; sliders have `min < max`; log sliders have `min > 0`. |
| VA2 | V1 | `applyControl` on the mock default state, deep-frozen | For each of the 42 ids, with a second valid value: the returned state differs from the input; the input is unchanged; for non-special ids only the value at `path` differs (deep equality elsewhere) and stored = shown / factor to 1e-12 relative. Spot values: `stick-diameter` 2.5 gives `design.stick.diameter === 0.0025` (1e-15); `mass` 35 gives 0.035; `metres-per-volt` 250 gives 2.5e-4; `follower-ideal` true gives `Infinity` and stores 2000 in `view.lastFiniteBandwidthHz`, then false gives 2000; `regions` 5 from H1 gives a `tableRequest` with `regions: 5` and `preset: "chain"`; `mask-preset` "H1" at 6 regions gives `tableRequest.regions === 4`; `signal-scale` 3 gives `table.L` = 3 x `baseL` (1e-12). `shownValue` inverts `applyControl` for every non-special id (1e-9 relative). |
| VA3 | extra | mock APIs | `defaultTable` for regions 2 to 8 and presets chain, hub, full, and H1 at 4: all dimensions as section 4.12 demands and `validateTable` accepts it; H1 at 5 throws. `knobsOf(H1)` has 12 entries with ids matching `/^A[1-4]\[\d+<-\d+\]$/`. `referencePlant(t).getKnobs()` equals the table entries addressed by `parseKnobId`. CSD shape `[42, M, M]`, Hermitian to 1e-12, diagonal real and > 0; transfer shape `[42, M, n]`. `requiredDynamics` throws for `spm`; gives `4 n` populations, `n` drives, `n` read-outs. `compile` (full, defaults, H1): 16 masses, 68 sticks, 36 followers; reduced: 4 masses; every node finite; every part node index < node count; `buildSheet.totals` equal the part counts; all checks `ok`. `harmonic` shape `[N, 3]`. `modes` has both kinds, ascending. `physical` has one load per mass, stick, damper, follower, driver. `simulate` returns `steps` samples per region. Same inputs give identical outputs twice. |
| VA4 | V1 | mock machine against mock reference, `relFrobenius` of transfers | Idealised and isolation 1: <= 1e-12 for `lag` and `none`. Defaults: between 1e-4 and 0.02. With `idealised: true`: isolation 0.9 gives > 0.03, isolation 0 gives > 0.5, and the error strictly rises along isolation 1, 0.99, 0.9, 0.5, 0. Each of these changes at least one of {transfer, `physical` loads, `checks`, parts or nodes}: variant, idealised, isolation, mass, timeScale, metresPerVolt, gravity, stick diameter, each of the three scales, stick length, material, followerBandwidthHz (2000 to 200), each tolerance percentage (0 to 1), tolerance seed (with diameterPct 1). `stick-scale-intrinsic` = 1 makes a `negative-stiffness` check fail. |
| VA5 | extra | `loopbackTransport(mock, "live")`, `createLiveClient`, one `submit` of the default input | Stages arrive in the order spectra, machine, anim, physical, modes, gap, then `settled` `complete`. `SpectraView.error.transfer` equals `relFrobenius(machine.transfer, reference.transfer)` recomputed in the test (1e-12); `rev` echoes the input; `knobValues` length 12. `MachineView.nodes.length === 3 * N`; every stick has a `stickClass`; `geom.diameter` set on sticks. `GapView.vsSpmTransfer` is between 0.05 and 0.3 for the mock. |
| VA6 | V2 | same, with the backend wrapped so calls are counted | After a first settled run: (a) only `anim.freqHz` changes: the only stage is `anim`; `compile` not called. (b) one gain changes: `spectra` arrives with `recompiled === false`; `compile` not called; no `machine` stage. (c) `design.mass` changes: `recompiled === true`; `machine` stage arrives. (d) only `driveLevel` changes: the only stage is `physical`. (e) `delayModel` `lag` to `spm`: `machineModel === "lag"`, `referenceModel === "spm"`, `compile` not called, `error.transfer > 0.05`; and when the design has `idealised: true` and isolation 1, `error.transfer` equals the `GapView.vsSpmTransfer` of the run before (1e-9). (f) an identical input again: no stage, `settled` `complete`. |
| VA7 | extra | mock backend wrapped; machine plant knobs start at zero; table with `planted` preset | The machine plant's `setKnobs` was called with exactly `referencePlant(table).getKnobs()` before its `csd`; `physical`, `modes`, `harmonic` received the same vector; no `knob-convention` warning. With a wrapped target whose reference plant reports knobs + 0.1: a `warning` with code `knob-convention` arrives. |
| VA8 | V2 | loopback with a `yieldFn` and a mock whose `csd` waits on a gate the test opens | Five `submit` calls in a row before the first spectra: the engine has received exactly one `live` message. Open the gate: after the first `spectra`, exactly one more `live` message is sent and it carries the fifth input; inputs 2 to 4 are never sent. The first run ends `superseded` (at least its `gap` stage is skipped), the second `complete` with `rev` of the fifth input. `busy` is true from the first `submit` until the last `settled`. |
| VA9 | V3 | `loopbackTransport(mock, "lab")`, `createLabClient` | `scenario("mock-fit")`: progress fractions non-decreasing within [0, 1]; resolves to a `Report` with `pass === true` and the three series groups. `mock-fail`: `pass === false`. `mock-report`: `pass === null`. Unknown id: rejects with a message. `fit(defaults with planted table, { plant: "machine", data: "reference" })`: at least one iteration callback; `truth` holds 0.338 at the knob with id `A2[3<-4]`; `maxAbsError < 0.05`; `sd` all > 0; trace costs non-increasing. `measure`: CSD `[42, M, M]`, Hermitian to 1e-12; a different `rig.seed` gives a different hash. `trace` impulse with `recordNodes`: `readout` per region of `steps` samples; `frames.count <= 400`. `sweep` 50 points: ascending, log spaced (ratio constant to 1e-9). `cancelAll()` during `mock-long` (with `delayScale` 0.01): the promise rejects with `name === "CancelledError"`; a later `scenario("mock-instant")` resolves. |
| VA10 | V1 | table operations on the mock H1 table | `planted`: only `A[1][2][3]` differs from `spm-default`, value 0.338. `random` seed 3 twice: identical; seed 4: different; only `knobCells` change; all within [-1, 1] and not all zero. `plantedAvailable` false for the chain preset at 3 regions. `toggleMask("forward", 0, 1, true)` adds two knob cells and sets `mask.forward[0][1]`; a diagonal toggle throws or returns the same table. `setGain` does not mutate. `exportTable` then `importTable` deep-equals (also with -32 entries). `importTable` of a table with a 3 x 4 `A[0]` gives `ok: false` with a message naming `A`. `machineDelayModel`: none to none, lag, pure, spm to lag. Session round trip with `followerBandwidthHz = Infinity` deep-equals. `installTable` clamps `driveRegion` 3 to 1 for a 2-region table. |
| VA11 | extra | `app/derive.ts`, `worker/numeric.ts` | `relFrobenius(a, a) === 0`; `relFrobenius(1.1 a, a)` = 0.1 (1e-12); shape mismatch throws. Rank-one CSD `x x^H`: coherence 1 (1e-12) for every pair. Diagonal CSD: coherence 0 off the diagonal. `entrySeries` of an entry `1 + i`: magnitude sqrt 2, phase 45 (1e-12). |
| VA12 | V1 | `scene/model.ts` on `toSceneInput` of the mock `MachineView` and on a 3-node hand fixture | Segment counts: a stick with 3 nodes gives 2 segments; totals per kind match the part list. One signal path per follower with a `link`. `motionScale`: for a phasor with largest amplitude `A`, `motionScale * A === exaggeration * 0.04 * diag` (1e-6 relative); 0 for motion `none` and for exaggeration 0. `poseNodes` phasor: phase 0 gives `rest + s re`; phase pi/2 gives `rest - s im` (1e-6). Frames: position 0.5 is the mean of frames 0 and 1. `segmentMatrix`: maps (0, -0.5, 0) to `a` and (0, 0.5, 0) to `b` (1e-6) for an axis-parallel and an oblique segment; radius scales x and z. |
| VA13 | V1 | `colourField` with the mock `MachineView` and `PhysicalView` | `stress`: unit "MPa", `values[i] === peakStress / 1e6` for a stick, `NaN` for a sensor part, `max` = largest finite value. `energy`: `0.5 * rmsForce * rmsDisplacement * 1e6`, scale log, label contains "approx". `displacement`: `rmsDisplacement * 1e6`, unit "um". `kind`: null. No physical data: null. |
| VA14 | V2 | `LatencyMeter` | `mark(5, "a", 100)`, `mark(6, "b", 110)`, `drawn(6, 150)`: `last` is `{ rev: 6, controlId: "b", ms: 40 }`, one sample. `drawn(7, 200)` with no open mark: nothing changes. `mark(8, "c", 300)`, `drawn(7, 350)`: nothing; `drawn(8, 360)`: `ms === 60`. |
| VA15 | extra | `buildSheetCsv` on the mock build sheet and on a row whose description is `rod, "spring" steel` | First line starts `part_id,kind,description,quantity`; one line per row plus header; the tricky description is written `"rod, ""spring"" steel"`; line ends `\r\n`; prop columns alphabetical. |
| VA16 | extra | `kit/hash.ts`, `kit/format.ts`, `kit/glossary.ts` | `hashFloats` is 8 hex characters, equal for equal content, different when one value changes or the order of two arrays swaps. `formatQty(0.0025, "m") === "2.50 mm"`; `formatQty(2667, "N/m") === "2.67 kN/m"`; `formatQty(Infinity, "Hz")` contains the infinity sign; `formatPct(0.00445) === "0.445 %"`. `GLOSSARY` has all 16 keys, each 40 to 260 characters. |

### 6.2 Playwright

| id | criterion | does | asserts |
|---|---|---|---|
| VP1 | **V1** | `openApp(page)` (real). Five tests, one per group, each with `test.setTimeout(300_000)`. For every control: apply the precondition, then change the value and probe. | The probe value differs after the change. Probes and preconditions: **model** = `modelHash`: `regions` 4 to 5 (also `data-knobs` changes); `mask-preset` to chain; `delay-model` to none; `signal-scale` x 2; `variant` to reduced; `idealised` toggled; `isolation` 0.5; `mass` x 2; `time-scale` 4; `metres-per-volt` x 2; `gravity` toggled; `stick-diameter` x 1.5; the three `stick-scale-*` x 1.5; `stick-length` x 1.2; `material` to another option (the backend must offer at least two); `follower-bandwidth` 200 (ideal off); `follower-ideal` toggled; `tol-diameter` 1; `tol-mass` 1; `tol-damper` 1; `tol-seed` + 1 (with `tol-diameter` 1); `rig-drive-level` x 2. **measured** = `measuredHash`, after clicking `btn-measure` and waiting for `data-lab-busy="false"` before and after: `rig-duration` halved; `rig-fs` to another option; `rig-sensor-noise` x 10 (or 0.01 if it is 0); `rig-estimator` to mar; `rig-mar-order` 4 (estimator mar); `rig-seed` + 1; and `rig-auto-measure` on, then `rig-seed` + 1 changes `measuredHash` with no click. **view** = `viewHash`: `anim-source` to mode; `anim-freq` 20 (harmonic); `anim-drive-region` to the second region (harmonic); `anim-mode` 1 (mode); `exaggeration` 2; `colour-by` to stress (also `legend-title` contains "stress", any case); `show-frame`, `show-signal-paths`, `show-labels` toggled. `anim-playing` off: `scene[data-playing]` is "false" and `data-frame` is equal in two reads 500 ms apart. `anim-speed` 3: `scene[data-cps]` is "3". Spectra panel: `spectra-quantity` to transfer and to coherence, `spectra-row` and `spectra-col` to index 1, `overlay-spm` and `overlay-pure` on: `data-hash` or `data-series` of the visible spectra plot changes. Each control is reset to its start value before the next one. The test also asserts that it covered every id in `CONTROL_IDS` (imported from the registry). |
| VP2 | **V1**, V3 | `openApp(page)` (real), open `tab-table`. | `cell-A2-3-4` is enabled; `cell-A1-1-2` is disabled (outside H1). Fill `cell-A2-3-4` with 0.338 and dispatch `change`: `plot-spectra-mag[data-hash]` changes and `getState().table.A[1][2][3] === 0.338`. `preset-planted` gives the same state from defaults; `preset-spm-default` restores 0; `preset-random` changes the hash and is repeatable for the same `table-seed`. `btn-mask-edit`, then check `mask-fwd-1-2`: `data-knobs` rises by 2 and `cell-A1-1-2` becomes enabled. `btn-table-export` downloads JSON whose `table` deep-equals `getState().table`; setting that file on `file-table-import` after a reset restores it. Importing a broken file shows text in `table-message` and leaves the state unchanged. |
| VP3 | **V2** | `openApp(page)` (real, default settings). For `stick-diameter`: five `dragSlider` moves to fractions 0.35, 0.5, 0.4, 0.6, 0.45, each followed by `waitIdle`, reading `window.__viewer.latency.last` after each. Then the same with five `setNumber` edits of `isolation`, and five edits of `cell-A2-3-4`. | After each move `latency.last.controlId` names the moved control and `latency.last.ms <= 300`. All 15 values are attached to the test report (`testInfo.attach`). No warm-up move is discarded. |
| VP4 | **V3** | `openApp(page)` (real). Drag `stick-diameter`, `isolation`, `exaggeration`; edit `cell-A2-3-4`; open `tab-tests`; pick the scenario row with `data-cost="instant"` if any, else `seconds`, else the first; click its Run; wait for `data-status` in {pass, fail, report} (timeout 110 s); visit every tab. Screenshots to `testInfo.outputPath`: whole page, each panel. | The scenario row's metrics element is not empty and its status is one of the three. Screenshot files exist and are larger than 10 kB. The console error list from `openApp` is empty at the end. `data-error` is empty. |
| VP5 | note | `openApp(page)` (real). | `delay-note` is visible; its text contains "not comparable" and "SPM" (any case). After `waitIdle` and a poll of at most 60 s, `gap-value[data-gap]` parses to a number in (0, 1.5). `setSelect("delay-model", "none")`: the note text changes and still contains "not comparable". `setSelect("delay-model", "spm")`: the note contains "gap". The note stays visible on every dock tab. At viewport 390 x 844 it is visible, and after scrolling to the page bottom its box is still inside the viewport (sticky). |
| VP6 | V3 | `openApp(page)` (real), open `tab-physical`. | `mode-list` has at least one `mode-row-*`; clicking the second row makes `scene[data-motion]` start with "mode" and `getState().view.anim.modeIndex === 1`. The number of `limit-row-*` with `data-ok="false"` equals the number of failed checks in `window.__viewer.results("machine").checks`, and `kpi-limits` shows that number. `stick-table` has one row per stick part. `btn-trace-run` fills `plot-trace` (`data-points > 10`). `btn-sweep-run` fills `plot-sweep`. In `tab-build`: `btn-build-csv` downloads text whose first line starts `part_id,kind,description,quantity` and has one line per build-sheet row plus one. |
| VP7 | narrow | viewport 390 x 844, `openApp(page, "backend=mock")`. | `document.scrollingElement.scrollWidth <= window.innerWidth`. `scene-canvas`, `plot-spectra-mag` and `ctl-stick-diameter` can each be scrolled into view and are at least 200 px wide (canvas, plot) or visible (control). `setNumber("stick-diameter", 2)` changes `modelHash`. A screenshot is saved. No console error. |
| VP8 | swap | `openApp(page, "backend=mock")`, then `openApp(page)`. | First: `app[data-backend="mock"]`, `backend-chip` contains "mock", `gap-value` contains "mock". Second: `data-backend="real"` and `backend-chip` does not contain "mock". |
| VP9 | V3 | `openApp(page, "backend=mock")`, open `tab-tests`. Run `mock-long`. | `scenario-progress-mock-long[aria-valuenow]` rises between two reads 1 s apart; `btn-cancel-lab` gives `data-status="cancelled"` within 2 s; then `mock-instant` reaches `pass`, `mock-fail` reaches `fail`, `mock-report` reaches `report`. During `mock-long`, `setNumber("isolation", 0.5)` still changes `modelHash` within 5 s (the live worker is not blocked). |
| VP10 | V3 | `openApp(page, "backend=mock")`, click `preset-planted`, open `tab-tests`, `btn-fit-run` with `fit-plant` = machine, `fit-data` = reference. | `fit-status[data-status]` reaches `done` within 30 s; `plot-fit-trace[data-points] >= 2`; `plot-fit-gains[data-points]` equals `data-knobs`; `fit-max-error` parses to a number below 0.05. |

Coverage: V1 by VA1, VA2, VA4, VA10, VA12, VA13, VP1, VP2. V2 by VA6, VA8, VA14, VP3. V3 by VA9, VP2, VP4, VP6, VP9, VP10. The permanent note by VP5. Phone readability by VP7. One-file swap by VP8.

---

## 7. Risks and open questions

### 7.1 Assumptions about the other categories (to be checked by the cross-checkers and by `viewer-lab`)

- **Q1. Knob convention.** `units.ts` rule 7 and the `Link` comment (`rate = rate0 * exp(knob)`) are read as: a knob value is the table's `A` entry (absolute log-gain); `rate0` does not contain it; `referencePlant(table).getKnobs()` returns the table's entries; a fresh `machine.plant(c)` starts at the prior means. The engine works under this reading and under "`rate0` contains the gain and knobs are relative", because it always copies the reference's knob vector to the machine. It **fails** under a mixed implementation (reference absolute, `rate0` already containing the gain): gains would count twice. The engine's `knob-convention` warning detects a reference that does not report table values; it cannot detect the double count.
- **Q2.** The three real `index.ts` graphs load in a Web Worker (no `node:` import; the experiment CLI is not reachable from `index.ts`).
- **Q3.** `Contraption.nodes` holds every node a part refers to; `Mode.shape`, `harmonic` and `Trajectory.nodeDisp` cover exactly those nodes in that order.
- **Q4.** `PartLoad.partId` equals `Part.id`. Part property names follow the contract's comment (`diameter`, `length`, `mass`, `stiffness`, `damping`, `gain`); otherwise `viewer-lab` maps them in `hints.propAliases`.
- **Q5.** `requiredDynamics` and `compile` are deterministic and do not throw on infeasible designs (contract). A throw is shown as an error and the last good data stays, dimmed.
- **Q6.** The machine's knob order equals `knobsOf(table)` (both come from `RequiredDynamics.knobs`).

### 7.2 Risks

| Risk | Likelihood | Reasoning and number | Mitigation |
|---|---|---|---|
| **V2 depends on the Machine category's speed.** The viewer's own overhead is small (two messages, 42 x M x M numbers, one canvas draw: estimated 20 to 40 ms). The rest of the 300 ms is `requiredDynamics + compile + plant + csd` at 42 frequencies. | Medium to high | A dense frame model of the default machine (68 sticks x 3 interior nodes x 6 DOF, plus masses: about 1 350 DOF) costs about 6.6e9 flops per complex solve, 2.8e11 for 42 frequencies: minutes in JavaScript. It only fits if the Machine category condenses each stick (for example an exact dynamic stiffness per stick, leaving 16 to 100 DOF) or reduces by modes. | The viewer asks for a budget of **200 ms** for compile plus spectra at defaults and **50 ms** for the knob-only path. `viewer-lab` measures and reports. The engine already avoids recompiling for gain edits and puts spectra first. If the budget is missed, VP3 fails with the measured numbers; nothing is hidden. |
| Software WebGL in the test browser blocks the main thread and inflates V2. | Medium | SwiftShader can take 30 to 100 ms per frame at 1440 x 900. | Render on demand; frame governor (4.5); `workers: 1` in Playwright. If VP3 fails only because of rendering, the report will show it (`SceneProbe.frameMsAvg`). |
| Locked Playwright specs are written before any UI exists. | Medium | A mismatch between spec and implementation cannot be fixed in the test. | Section 3.9 fixes the control contract in terms of `data-testid` and events, not Tweakpane internals; section 3.11 fixes every id. Implementers must conform. |
| Stage-1 packages meet only at integration. | Medium | `viewer-app` imports `viewer-render` by signature. | Signatures are verbatim in section 3.7; `viewer-render` imports nothing from the app; `main.ts` reaches the demo by glob. |
| Scenario reports give no axis labels or grouping. | Medium | `Report.series` has only id, label, x, y. | Hints file written by `viewer-lab` after reading the real scenarios; a generic fallback (4.14). Change request C1. |
| Real geometry differs from the mock's (follower nodes, interior stick nodes, property names). | Medium | The contract leaves these open. | Drawing rules depend only on kind and node count (4.5); aliases in `real/`. With two-node sticks, bending inside a stick cannot be seen; the mode list still reports parasitic modes. |
| The gap shown is against this project's port of `spm_dcm_delay`, not against SPM25 itself. | Certain | Criterion T4 is unverified until `.mat` files arrive. | The Compute tests panel says so in words (3.10). |
| The "spm" reference is slow or unstable for some tables (8 regions, random gains). | Low to medium | 64 x 64 matrices and a 256-term series; unstable tables may throw. | Gap is the last stage, abandoned when a newer input waits, errors shown as "not available". |
| Tweakpane internals change (class names used for test ids and log rows). | Low | Version pinned at 4.0.5 by the lock file. | One adapter file; `e2e/shell` covers it. |
| Cancel by terminate loses the lab worker's caches. | Certain, minor | The next lab job recompiles. | Accepted (K2). |
| A long trace with node recording uses much memory in the worker. | Low | 2 000 steps x 1 500 nodes x 3 x 8 bytes = 72 MB before thinning. | Steps capped at 4 000 (2 000 when recording), frames thinned to 400 and sent as 32-bit floats. |
| Phone: Tweakpane rows are small touch targets. | Medium | Row height about 20 px by default. | The shell raises `--tp-container-unit-size` on narrow screens. The goal is "readable"; VP7 checks one control edit works. |
| Other units' unfinished code breaks whole-repo `tsc` while stage 1 runs. | Medium | `npm run build` type-checks everything. | Stage 1 uses the dev server (`SIM_DEV=1`) and checks only its own paths (section 5). |
| A stale preview server on port 4173 serves an old build. | Low | `reuseExistingServer: true`. | The gate stops any server on 4173 before `npm run e2e`. |

### 7.3 Change requests (the plan works if each is refused)

| # | File | Change | If refused |
|---|---|---|---|
| C1 | `src/contracts/experiment.ts` | `Report.series` items gain optional `plot?: string; xLabel?: string; yLabel?: string; yScale?: "linear" | "log"`. | Hints file and generic fallback (4.14). |
| C2 | `src/contracts/experiment.ts` | `ExperimentApi.run` options gain optional `table?: DcmTable; params?: DesignParams; rig?: RigConfig`, so a scenario can run on the design on screen. | Scenarios run at built-in conditions and say so; "Measure" and "Fit back" cover the current design (K14). |
| C3 | `src/contracts/machine.ts` | `PartLoad` gains optional `energyJ?: number` (mean stored energy). | Proxy `0.5 * rmsForce * rmsDisplacement`, labelled approximate (K16). |
| C4 | `src/contracts/experiment.ts` | `ExperimentApi` gains optional `record?(c: Contraption, rig: RigConfig, knobs?: ArrayLike<number>): { fs: number; signals: Float64Array[] }` (the rig's own time series). | Time traces use tap, step, sine and white-noise test signals (K17). |
| C5 | `src/contracts/machine.ts` | Comment on `Part.props` fixes the names `diameter, length, mass, stiffness, damping, gain`; comment on `Part.nodes` allows a stick to list interior nodes in order. | Alias table in `real/`; sticks drawn straight. |
| C6 | `playwright.config.ts` (tooling, not a contract) | Replaced by the version in section 5.1 (adds the `acceptance` project, `workers: 1`, `SIM_PORT`, `SIM_DEV`). | `viewer-app` instead adds `playwright.acceptance.config.ts` with the same content and the gate runs `npx playwright test -c playwright.acceptance.config.ts`. |

### 7.4 Questions for the owner

1. Scenarios run at fixed built-in conditions (the contract gives them no table or design). Is that enough together with "Measure" and "Fit back" on the current design, or should scenarios follow the sliders (change request C2)?
2. Time traces: are tap, step, sine and white-noise test signals enough, or do you want the trace of a real rig run with the model's own drive (change request C4)?
3. On a phone the page is readable and controls work, but the 3D view needs a tap to unlock orbiting. Acceptable?
4. The last session is restored from the browser's local storage at start. Wanted, or always start from defaults?

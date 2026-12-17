# Addendum to the five plans

Written by the coordinator on 2026-12-17 after the cross-check of the five plans.
**Where this file and a plan disagree, this file wins.** Read the part for your unit before you start.
The contract files in `src/contracts/` and `docs/GRAND_PLAN.md` already contain the accepted changes.

## A. For every unit

A1. **Scoped checks only.** Other units are built at the same time and their locked tests are red until they are done. Wherever a plan's definition of done or gate says `npm run check`, `npm run typecheck`, `npm run lint` or `npm test` for the whole repo, use instead, for your directory `<dir>` and unit `<unit>`:
- `npx tsc --noEmit 2>&1 | grep -E '^(src/<dir>|tests/acceptance/<unit>)/'` prints nothing;
- `npx eslint src/<dir> tests/acceptance/<unit>` is clean;
- `npx vitest run src/<dir> tests/acceptance/<unit>` passes.
Errors in files of other units are not yours and are not to be fixed by you.

A2. **Slow tests.** A test file that takes more than about 20 s is named `*.slow.test.ts` and wraps its suites in `describe.skipIf(!process.env.SIM_SLOW)`. A unit's own integrator and gate run with `SIM_SLOW=1`. `vite.config.ts` and `package.json` stay as they are.

A3. **Locked tests** under `tests/acceptance/<unit>/` are written first by the test author and are not edited by implementers or integrators. If one has a programming error (wrong import, wrong call, contradiction with the plan, the contract or this addendum), report it in your return value with the exact correction you propose. A reviewer rules on it; only the fixer applies an approved correction. A tolerance, threshold or assertion is never loosened or removed.

A4. **Do not commit.** Only the test author (its tests) and the gate agent commit.

A5. **Python bytecode.** Run Python with `PYTHONDONTWRITEBYTECODE=1`. `sim/oracle/spike/` must stay unchanged.

## B. Contract change requests: rulings

| Request | Ruling |
|---|---|
| Target: `RequiredDynamics.knobValues` | Accepted as **optional** `knobValues?`. Informative only. Plants compiled from dynamics still start at each knob's `priorMean`; callers set table values with `setKnobs`. |
| Target: `defaultTable({ modes })` | Refused. Use `target.extras.syntheticLeadfield` and `extras.withLeadfield`. |
| Target: `DcmTable.spm` (SPM's `d`, `f`) | Refused. `extras.spmPredict` covers criterion T4. A loaded table played through a plant does not include SPM's structured innovations or filter; the loader says so in its result. |
| Target: comment on `DcmTable.c` | Accepted. |
| Target: dependency `fflate` | Accepted; it is in `package.json`. Compressed (v7) MAT v5 files are supported. |
| Experiment: `RigConfig.drive?` | Accepted. |
| Experiment: comments on `simulate`, `KnobSpec.min/max`, `setKnobs` | Accepted. |
| Experiment: `MachineApi.calibrate?` | Refused. The reference-point calibration inside experiment is enough. |
| Viewer C1: `Report.series` gains `plot?`, `xLabel?`, `yLabel?`, `yScale?` | Accepted. |
| Viewer C2: `run()` takes table, params, rig | Refused. Scenarios run at built-in conditions; "Measure" and "Fit back" work on the current design. |
| Viewer C3: `PartLoad.energyJ?` | Refused. Use the proxy `0.5 * rmsForce * rmsDisplacement`, labelled approximate. |
| Viewer C4: `ExperimentApi.record?` | Refused. Time traces use test signals through `MachineApi.simulate`. |
| Viewer C5: `Part.props` names, stick interior nodes | Comment accepted, with the **machine's** convention: a stick's `nodes` are its two ends; interior display nodes are `props.interiorStart .. interiorStart + interiorCount - 1`. |
| Viewer C6: `playwright.config.ts` | Accepted; `viewer-app` owns and replaces that file. |
| Python packages numpy, scipy (through `uv`) | Accepted. |

## C. Foundation

No change beyond part A.

## D. Target

D1. **Gap numbers.** Under the frozen `lag` model the gap to SPM's operator is 0.379 (lag against pure 0.021, lag against none 0.196). The spike's 0.188 and 0.174 belong to the two diagnostic variants. Keep both sets in the fixtures and in `extras.delayGaps`, as planned.

D2. **Speed test X-speed**: `referencePlant(t)` construction plus `transfer` plus `csd` on the 42 bins takes at most 30 ms (median of 5) for the default 4-region table and delay model `lag`. The limit comes from the viewer's 300 ms budget, which rebuilds the reference on every gain edit.

D3. `target-oracle` done-when: `git status --porcelain sim/oracle/spike` is empty.

D4. Fixtures of 4 to 5 MB in git are accepted.

## E. Machine

E1. **Tolerance scatter is per unit, as in the spike** (machine 4.11 and 1.3 item 8). Draw ONE diameter error per population unit and apply it to all eight suspension rods of that unit; one per link stick. Draw order: per unit mass, damper, suspension; then per link powered stick, passive stick. `diameterPct = 0.25` then gives 1% scatter on each unit's suspension stiffness and on each link stick. `damperPct` and `massPct` act as their names say.

E2. **Speed test MAP-15**: `compile + plant + csd(42 bins)` median at most 200 ms; `setKnobs + csd` median at most 20 ms. If the first is missed, compute the dynamic limit checks lazily (on first read of `checks`) so that `compile -> plant -> csd` does not pay for them.

E3. **Frame part**: its 8 nodes are the box corners in the order `i = 4*ix + 2*iy + iz` (ix, iy, iz in {0, 1}: low and high side along X, Y, Z). Followers list `[stage, stage mount, source mass]`. Sticks list two ends and name interior display nodes through `props.interiorStart` and `props.interiorCount`. These are now in the contract comment.

E4. **Work split in machine-mapping.** `map-runtime` and `map-reduced` both come after `map-design` and run in parallel. `src/machine/index.ts` is owned by **`map-runtime`**; it exports the machine API built with the reduced-variant builder imported from `./mapping/reduced`. `map-reduced` owns `src/machine/mapping/reduced/` and creates `reduced/index.ts` with the agreed export as its first step. If the reduced variant is unfinished or wrong at the gate, the unit may still pass: criterion M5 is report-only, and a missing reduced variant must surface as the failing `reduced-variant` check, never as a crash.

E5. `harmonic`, `modes` and stick resonances: the analytic plant keeps stick modes only below the kept-mode limit, so stick resonances above it appear in the mode list and in `firstResonanceHz`, not in `transfer`. Say so in the `physical` notes.

## F. Experiment

F1. **Truth must not reach the fit through calibration** (experiment 4.9, D10). Add rule 7 to D10: a calibration reference table must differ from every target's truth table. Define in `scenarios/lab.ts` the helper `lagTargets(seed) = plantedTargets(stdTable(), truthVector(seed + 100))` and use it in `rig-in-the-loop`, `isolation-sweep`, `follower-bandwidth-sweep` and `record-length-sweep`. E3 part (a) stays judged uncalibrated on prior means; its calibrated companion number uses `truthVector(seed)` targets. E3 part (b) builds its targets from `truthVector(s)` tables, not from the table the calibration used. Add a unit test that the knob vector at which the calibration reference is taken differs from each target's base.

F2. **E3 (b)** is judged on the calibrated machine and the uncalibrated result for the same 8 seeds is reported beside it, as planned. The owner settled this on 2026-12-17 (card D2); still keep the judged/reported choice in one constant so it can be flipped.

F3. **Scatter definition**: `SCATTER_1PCT = { diameterPct: 0.25, massPct: 0, damperPct: 1 }`, with the machine drawing per unit (E1 above). Also report the effective per-unit stiffness scatter as metric `e3b.unit-stiffness-scatter`.

F4. **E5** as now worded in GRAND_PLAN section 8 (on-state: all extrinsic gains at +2, coherence at least 0.2; off-state: extrinsic knobs at -32, at most 0.05).

F5. **E1**: `effectiveAverages` is the sum over blocks of the per-block value; the E1 slope uses that total.

F6. **`fm.signal-share`** is `|T diag(Gu) T^H|_F / |S|_F`, computed from the reference plant's transfer and the model spectra.

F7. **Sensor noise in metres.** Report `sensorNoise * metresPerVolt` wherever sensor noise is reported (40 pm RMS at the defaults; the fit failed near 1 nm), add metric `ril.sensor-noise-limit-m`, and drop the claim that eddy-current sensors reach this. It needs high-end capacitive or interferometric sensing.

F8. **Expose the fit settings**: `experiment.extras.constants` exports `FIT_RIG` and `FIT_ANALYTIC` so the viewer does not copy numbers.

F9. **Series for the viewer**: every series a scenario emits fills `plot` (for example `e2.gains`, `fm.spectrum`), `xLabel`, `yLabel` and `yScale`; gains series use the words `true` and `recovered` in their ids.

F10. **MAR order**: in pipeline mode, if the requested order is too high for the window, lower it to the largest feasible value and add a note to the result instead of throwing.

F11. `.gitignore`: the file is `sim/.gitignore` (it exists); append `lab-reports/`.

F12. Negative control E4: expect a recovered difference near 0, not the spike's +0.07; the criterion is only that it misses.

## G. Viewer

G1. **Fit with the rig in the loop** (viewer 4.7, job `fit`, `plant: "rig"`): build the rig with `{ ...input.rig, drive: "multisine" }`, wrap it with the experiment's reference-point calibration taken at the **default** table, and pass `experiment.extras.constants.FIT_RIG` as fit options. If the current table equals the default table, show the line "calibration point equals the table being fitted: this run cannot show an error". Add one sentence to the panel: the rig fit uses a known periodic test drive, one region at a time. `measure` stays in noise mode. No new control. Add a Playwright test on the real backend: `fit-plant = rig`, `fit-data = reference`, planted preset; `fit-status` reaches `done` and `fit-max-error` is shown (no threshold). When the fit data come from the noise rig, show the estimator's predicted error beside the result.

G2. **Drawing real parts** (viewer 4.5, 4.7): sticks with `props.interiorCount > 0` are drawn as the polyline end A, interior nodes, end B; a follower box is drawn at its **first** node (the stage) and its signal path runs from the source mass (third node) to it; a frame with exactly 8 nodes is drawn as the 12 edges of the box in the corner order of E3. Change the mock (viewer 4.9) to the same shapes so the locked tests exercise them.

G3. **Mock equals real conventions** (viewer 4.9, 3.2): mock `knobsOf` order is class, then source ascending, then target ascending; mock `hub` sends forward links into region N (`forward[n-1][s]`); mock H1 exists for any N as in the target plan (`s -> N` for `s = 1..N-2`, plus `N -> N-1`). Drop the rule that H1 forces 4 regions. Update VA2 and VA3 accordingly before they are locked.

G4. **Control ranges** (viewer 3.2): `stick-diameter` is a logarithmic slider from 0.1 to 3 mm; `rig-mar-order` ranges 2 to 12; the table editor takes its limits from the knobs' `min` and `max`.

G5. **Gap texts** (viewer 3.8, 3.10): no hard-coded gap numbers. Show the live `GapView.vsSpmTransfer` and `vsPureTransfer`, and the fixed sentence: "At SPM default values the lag model is about 38% from SPM's delay operator and about 2% from pure delays. Results are not comparable with the paper's SPM gains."

G6. **Impulse test signal** (viewer 4.8): sample 1 is `a / dt`, every other sample 0 (a full triangle of area `a` under first-order hold).

G7. **Physical panel** (viewer 5.4 item 6): stick resonances are shown in the mode list and the stick table (`firstResonanceHz`); they appear in a sweep only when below the machine's kept-mode limit. Show sensor noise in metres as well as in model volts.

G8. **Work split.** `viewer-data` has `after: [viewer-app, viewer-render]` and `needs: []`; it develops on the mock. Its real-backend journey check moves to the viewer integrator, who runs it once `viewer-lab` has delivered `src/viewer/real/`.

G9. Local storage restore of the last session and the tap-to-unlock 3D view on a phone are accepted as planned.

# Grand plan: a stick-coupled machine that plays a DCM table

Status: contracts frozen on 2026-12-17 after the physics spike and owner decision D1.
Owner decisions are marked **[owner]**. Changing one needs the owner.

## 1. Purpose

The repo plans how to move the heavy EEG step (stage 02 of the Paper 2 pipeline, the spectral DCM fit) into physics. This prototype simulates one candidate machine made of solid parts and answers: can it play a DCM table, how well, and what would it take to build.

"Play a DCM table" **[owner]**: a table of link log-gains goes in, cross-spectra come out and are checked against a digital reference; then a fit-back loop turns the machine's knobs until its spectra match a target and reports the recovered table.

## 2. What the spike settled (read `oracle/spike/RESULTS.md`)

- With delays off, a machine built element by element equals the linearised SPM canonical microcircuit to 4.6e-10.
- SPM's delay operator (`spm_dcm_delay`) is a dense matrix operator: 217 position and 216 velocity couplings where the link pattern has 52. No sparse machine realises it. Under the frozen `lag` model (self terms instant) the machine is **38% away from it** (0.379; lag against pure delays is 0.021). The spike's 18% was for a machine with lighter dampers that imitate SPM's 1 ms delay on each population's own term; that variant is kept as a diagnostic in the reference only.
- Fitted gains do not carry between delay treatments.
- **[owner, D1 = a]** The machine is judged against **its own physical delay model**: a first-order lag `1/(1 + s d)` on each directed link (1 ms intrinsic, 8 ms extrinsic), self terms instant. This is delay model `"lag"` and it is the default everywhere. `"none"` is a switch. `"pure"` (true delay per link) and `"spm"` (SPM's operator) exist in the reference only, to show the gap as a number. Consequence, to be stated wherever results are shown: **results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.**
- A 5% mismatch between the machine and the model used to interpret it moves fitted gains by about 0.5 log units. Accuracy targets are therefore sub-percent.
- At SPM default values with unit lead field, 94% of the spectrum is channel noise. Default tables use a lead-field scale where signal dominates.

## 3. The machine (reference concept; the Machine planner refines, may not replace)

- **Population unit**: a mass guided on one axis by bending sticks, with a viscous (eddy-current) damper. `v'' + 2v'/tau + v/tau^2 = input/tau` is a critically damped mass on a spring with natural frequency `1/tau` (tau = 2, 2, 16, 28 ms: 80 to 5.7 Hz at real time).
- **Stick = spring**: cantilever stiffness `3EI/L^3`; thickness acts to the 4th power. Sticks have distributed mass and their own resonances, which the frame model must show.
- **Directed link** **[owner]**: a contactless sensor reads the source mass; a follower stage copies it times a signed gain with a first-order lag equal to the link delay; a stick carries the force to the target. The follower gain is the run-time knob (one DCM table entry). Self-inhibition is plain added stiffness.
- **Passive compare** **[owner]**: `isolation` from 1 (powered) to 0 (the same stick tied straight to the source mass through a lever of the same ratio).
- **Drive and readout**: one force actuator per region on its ss mass, with the innovation spectrum; displacement sensors on the output populations; lead-field mix done digitally.
- **Variants** **[owner]**: `full` (one mass per population; 16 units, 36 powered links for the 4-region H1 model) and `reduced` (one resonator per region; its error is reported, never judged, and it is built last).
- **Build level** **[owner]**: no workshop constraint. Continuous sizes and ideal parts by default; tolerance and stock sizes are optional controls.
- Spike numbers to design around: at 20 g per population, total stiffness 49 to 6333 N/m, dampers 1.4 to 13.7 N s/m (high for eddy current: lower mass or slower time scale helps in proportion), link sticks 12 to 2667 N/m (0.8 to 3.1 mm steel at 100 mm). Follower gain 1 makes 6 of 16 suspensions negative; gain 2 or more does not. Follower lag as delay needs only 160 Hz (1 ms) and 20 Hz (8 ms) of bandwidth.

## 4. Stack

Browser app in TypeScript: Vite, three.js, Tweakpane, uPlot, a Web Worker for compute. Own linear 3D frame solver (beam elements, lumped parts, non-symmetric follower terms); no game physics engine, because small elastic vibration needs exact frequency response, modes and stresses. Numerics through `ml-matrix` and `fft.js` behind our own interface. An independent numpy oracle in `oracle/` (run with `uv`) writes golden fixtures into `fixtures/`. Tests: vitest and Playwright.

Compute objects (`Contraption`, `RequiredDynamics`, `Plant`) hold functions and opaque state, so they live inside the worker; only plain data crosses to the page.

## 5. Sub-categories

Grouped by what binds together **[owner]**. Code in `src/<dir>/`, exported only through `index.ts`. Each `index.ts` exports one object implementing its API interface from `src/contracts/`.

| # | Category | Dir | Holds | May import | Provides |
|---|---|---|---|---|---|
| 1 | Foundation | `foundation` | real and complex dense linear algebra, eigenvalues, matrix exponential, FFT, seeded random numbers, least-squares optimiser, `CTensor` helpers | contracts | numerics for all |
| 2 | Target (L0 to L1) | `target`, `oracle/`, `fixtures/` | DCM table, linearised canonical microcircuit, the four delay models, spectra, lead field, numpy oracle, SPM `.mat` loader | contracts, foundation | `TargetApi` |
| 3 | Machine (L2 to L3) | `machine` | frame elements, materials, assembly, frequency response, modes, time stepping; table-to-machine mapping, variants, links, drive actuators, limits, build sheet, 3D geometry | contracts, foundation, target | `MachineApi` |
| 4 | Experiment (L4 to L5) | `experiment` | drive signal, sensors, sampling, spectrum estimators, fit-back, scenarios, pass criteria, CLI | contracts, foundation, target, machine | `ExperimentApi` |
| 5 | Viewer | `viewer`, `e2e/` | 3D scene, controls, table editor, physical-data views, test panel; no physics | all | the app |

Review units for the build: `foundation`, `target`, `machine-mechanics` (elements to time stepping), `machine-mapping` (mapping to geometry; reduced variant last), `experiment`, `viewer`.

## 6. Contracts

The frozen types are the files in `src/contracts/`; they are the contract. Read them in full. Key points:

- `Plant` (`plant.ts`) is the one interface everything plays through: knobs in, `csd(freqs)` out (asynchronous). The digital reference, the analytic machine and the measured rig are all `Plant`s.
- `RequiredDynamics` (`target.ts`) is the medium-neutral hand-over from Target to Machine: populations with tau, signed directed links with rate, delay and knob index, drives, readout, spectra. It states the equation each population obeys.
- `Contraption` (`machine.ts`) carries the compiled machine: nodes, parts, checks, build sheet, and an opaque solver handle.
- `units.ts` fixes units: SI; Hz at boundaries; model time and model volts at every boundary; two-sided spectral density per Hz built exactly as `spm_csd_mtf` does.
- The single error metric: relative Frobenius error `|a - b| / |b|` of the complex transfer or CSD over the 42 bins from 4 to 45 Hz.

Rules for every agent:
1. Do not edit `src/contracts/`, `package.json`, or anything under `tests/acceptance/`. Ask for changes in your return value.
2. Import another category only through its `index.ts` (lint enforces this).
3. Never weaken a threshold, skip a test or special-case a test input to get green. Report the measured number instead.
4. Every equation taken from SPM cites file and line of the SPM source (`https://raw.githubusercontent.com/spm/spm/main/...`); fetch it, do not work from memory.
5. Deterministic: every random draw takes a seed.

## 7. Viewer must offer **[owner]**

- **Controls**: number of regions (2 to 8; mask presets H1, chain, hub, full; editable mask), full or reduced, delay model, isolation, stick thickness (global and per class), stick length, material, mass, time scale, metres per volt, follower bandwidth, gravity, tolerance, seed; rig: duration, sample rate, sensor noise, drive level, estimator; motion exaggeration, colour-by (stress, energy, displacement).
- **DCM table editor**: the four gain classes as target x source grids, masked cells greyed; presets (SPM default, +0.338 on A{2} 4->3, random); JSON import and export.
- **Compute test panel**: run scenarios, pass or fail with numbers, reference against machine spectra, true against recovered gains, and the standing gap to SPM's delay operator.
- **Physical data panel**: time traces, spectra, transfer functions, mode list with mode-shape animation, per-stick stress, buckling and resonance margins, follower force, stroke and power, limit warnings, build-sheet export.

## 8. Acceptance criteria

Thresholds come from the spike. Changing one needs the owner.

**Target**
- T1. TypeScript reference equals the numpy oracle to 1e-8 on Jacobian, transfer and CSD for all four delay models over at least 20 random tables.
- T2. The oracle reproduces the spike: stability (largest real eigenvalue -30.6 1/s under `spm`), and the spike's gaps no-delay vs spm 0.289, first-order vs spm 0.188, all-terms-delayed vs spm 0.174 (each within 0.005). The last two are the spike's diagnostic variants, not the contract models: the contract `lag` and `pure` models are 0.379 and 0.372 from spm (section 2).
- T3. `requiredDynamics` integrated directly equals `referencePlant` for `none`, `lag`, `pure` to 1e-8.
- T4. Equality with SPM25 output itself is **unverified** until `.mat` files arrive. The loader test is skipped without data and says so.

**Machine**
- M1. Frame benchmarks: cantilever tip stiffness and first three bending frequencies within 1% of the analytic values; single mass-spring-damper response exact to 1e-9; any passive assembly reciprocal to 1e-9; time stepping agrees with frequency response to 1% on a multi-mass system.
- M2. **Idealised full machine equals the reference transfer to 1e-6** for delay models `none` and `lag`, over 10 random tables, for 2 to 8 regions.
- M3. Realistic default design (distributed-mass sticks, gravity on, finite follower bandwidth, no tolerance): transfer error against the `lag` reference at most **1%**, every limit check passes, no negative suspension stiffness.
- M4. Isolation sweep reproduces the spike's shape: error at 0.9 above 20%, at 0 above 80%.
- M5. Reduced variant: error reported as a number in the report; no threshold.

**Experiment**
- E1. Measured CSD converges to the analytic one as the record grows (error falls with the square root of the number of averages; slope checked).
- E2. **Fit parity**, noise-free, signal-dominated, data from the `lag` reference: fitting with the idealised machine in the loop recovers the knobs within 0.01 of what fitting with the reference in the loop recovers.
- E3. **Planted difference**: two tables differing by +0.338 on A{2} 4->3. (a) With the realistic default machine in the loop, uncalibrated, the recovered difference is within 0.338 +- 0.05. (b) With 1% stiffness scatter, within +- 0.12 over 8 seeds, judged on a machine calibrated once against the digital reference at a table that differs from every target's truth; the uncalibrated result for the same seeds is reported beside it (planning measured it at 0.13 to 0.19, a narrow miss). The owner settled this on 2026-12-17 (card D2: judge calibrated, show both numbers). "1% stiffness scatter" means `tolerance = { diameterPct: 0.25, massPct: 0, damperPct: 1 }` with ONE diameter draw per unit (all its suspension rods) and one per link stick, as in the spike's probe.
- E4. Controls that must fail, with numbers reported: passive links (isolation 0), and fitting `spm`-generated data with the machine (the spike got +0.07 for the planted +0.338 with trimmed dampers; under the frozen lag model planning expects a value near 0; either way it must miss).
- E5. Coupling control: with all extrinsic gains at +2 the largest coherence between regions is at least 0.2; with the extrinsic followers switched off (knobs at -32) it is at most 0.05. (At prior gains the regions are already nearly incoherent, 0.015, so the original wording would have passed trivially.)
- E6. Identifiability is reported (singular values of the sensitivity of the CSD to the knobs).

**Viewer**
- V1. Every control changes the model or the view (Playwright checks each).
- V2. At default settings a slider move refreshes spectra within 300 ms.
- V3. A Playwright run loads the app, moves sliders, edits the table, runs a scenario and saves screenshots; no console errors.

## 9. Team and process **[owner]**

- Planning workflow: one planner per category (Fable, high effort) writes `docs/plans/<category>.md`; two cross-checkers (Opus, high effort).
- Build workflow (Opus, high effort): per review unit, a test author writes locked acceptance tests into `tests/acceptance/<unit>/` first; implementers work in parallel on disjoint files; an integrator makes the unit pass; reviewers report; a fixer fixes blocking findings; a gate agent re-checks and commits the unit's paths.
- Scheduling is per work package: a package starts when the packages listed in its `after` are done and the review units in its `needs` have passed their gate. Gates stay per review unit.
- **Scoped checks.** Units run in parallel and locked tests are red until their unit is built, so a unit's definition of done and its gate use only: `npx tsc --noEmit` filtered to the unit's own paths (no line starting with `src/<dir>/` or `tests/acceptance/<unit>/`), `npx eslint` on those paths, and `npx vitest run` on those paths. Whole-repo `npm run check` runs once, at the end. Tests that take more than about 20 s are named `*.slow.test.ts` and run only when `SIM_SLOW=1` (use `describe.skipIf(!process.env.SIM_SLOW)`); a unit's own gate and the final acceptance run set it.
- **Locked tests.** Only a programming error in a locked test (wrong import, wrong call, contradiction with the plan or contract) may be corrected, only by the fixer, only after a reviewer has approved that exact correction, and it is listed in the unit's report. A tolerance, threshold or assertion is never loosened or removed that way.
- `docs/plans/ADDENDUM.md` holds the amendments made after the cross-check. Where it and a plan disagree, the addendum wins.
- Git: branch `sim-prototype`, one commit per review unit when it passes its gate, nothing pushed.
- **Final review [owner].** After the build and its end-to-end acceptance, one reviewer (Fable, high effort) judges the finished prototype against `docs/OWNER_BRIEF.md`: whether the solution actually fits what the owner asked for, in function and correctness. It must flag every place where a need was reinterpreted, narrowed or loosened to fit the solution, including in this plan, the addendum and the acceptance criteria themselves. It starts from the owner's words, not from the project's own account of them.

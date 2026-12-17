# Final review: does the prototype fit what the owner asked for

Date: 2026-12-17. Branch `sim-prototype`, commit `bffbbed`. Reviewer: one independent reviewer (Fable), as the owner asked. Yardstick: `docs/OWNER_BRIEF.md` only. I changed no tracked file except this one.

How I worked: I wrote my own list of needs from the owner's words first. Then I ran the product (tests, lab, oracle, the viewer in a real browser, and my own probe scripts). Only after that did I read the grand plan, the addendum, the plans and the acceptance report, and compared the three.

Words used below. *Reference*: the project's own digital DCM model. *Lag model*: the machine's own way to delay a signal (a smooth first-order lag). *SPM delay operator*: the way the paper's software (SPM25) treats delays. *Gain*: one number of the DCM table (a log-gain of one link). *Log unit*: the unit of a gain; the paper's headline effect is +0.338 log units. *Rig*: a time simulation of the machine with sensors and noise. No hardware exists.

---

## 1. Verdict

The prototype is real, it works, and it is honest about most of its limits. The viewer needs are met as the owner meant them. The process needs are met.

The core need, "play a DCM table with meaningful results", is **met only under narrower readings**. Two of them the owner agreed to (D1, D2). Several others were set by the project and are not in the owner's decision table:

- The machine plays a model that is **38 % away** from the paper's own DCM (SPM's delay treatment). The owner agreed to judge the machine on its own delays (D1). But the grand plan frozen right after that decision said "18 %". The figure became 38 % one hour later, and no record shows that the owner saw it.
- "Fit back" recovers **12 gains** when everything else in the table is already known, from **noise-free spectra made by the same model**. Under those conditions it truly works (I checked with my own hidden values). It does not work on spectra of the kind an EEG recording gives, and it does not work on spectra made by SPM's model.
- "Both, switchable" is delivered as a switch. The second variant (one resonator per region) **does not work as a DCM player**, and the viewer header shows it as "0 failed, all met".

"Can be made in the real world" **cannot be verified** by this prototype. The simulator's own numbers describe a precision instrument: motion of 2 micrometres, position sensing below one nanometre, 36 piezo stages, wire held to 0.25 %. Several real-world effects are not simulated.

I found no error in the physics or the numbers I checked. I found some small faults in the viewer and in the reports (section 4).

So: the solution fits the viewer and process needs. For the central need, the bar was moved to where the solution is. Most of the moves are stated openly in `ACCEPTANCE.md` section 4.2, but they were not all put to the owner as decisions. Section 6 lists what I would put to the owner now.

---

## 2. The needs, one by one

Verdict words: **met** / **met under a looser reading** / **partly met** / **not met** / **cannot be verified**.

| # | Owner's words | What was delivered | Verdict | Evidence |
|---|---|---|---|---|
| 1 | "3d simulator prototype" | A browser app with a 3D scene of masses, sticks, dampers, followers and frames, backed by a real mechanical model (beam sticks, gravity, time stepping). | **met** | Built and ran it (`npx vite build`, preview). Shots `a01-first.png`, `b-regions-8.png` |
| 2 | "play a DCM table" = "table in, cross-spectra out and checked against a digital DCM prediction" | Table in, cross-spectra out. The default machine is 0.343 % from the reference. But the "digital DCM prediction" is the project's own model with the machine's own delays. Against SPM's delay treatment the gap is 37.9 % (transfer) and 26.9 % (cross-spectra). Against SPM25 itself: never checked (no SPM file). | **met under a looser reading** (owner agreed D1; see 3.1 for what the owner was shown) | My lab run: `fm.realistic` 0.343 %, `spm-gap` 0.379 / 0.269. Viewer banner states it on every screen |
| 3 | "plus a fitting loop that recovers the table from spectra" | A fit that recovers the 12 between-region gains. All other values of the table (time constants, inner gains, delays, noise spectra, sensor mapping; about 167 more in the paper's fit) are fixed at their true values. Data are noise-free spectra from the same lag model. | **partly met** | See 3.3 and 3.4. My probe `p5.mts`: hidden gains recovered within 0.012 to 0.019 log units; with SPM-made data the error is 2.27; with rig-noise data 0.60 |
| 4 | "with meaningful results" | Meaningful as a proof that the machine model and the digital model agree with each other. Not comparable with the paper's gains. Says nothing yet about a real recording. | **partly met** | `ACCEPTANCE.md` 4.2.2, 4.2.5, 4.2.6; E4 control: machine fitting SPM-made data returns -0.20 for a planted +0.338 |
| 5 | "using solid mediens (such as sticks...)"; decision "Powered sticks + passive compare" | Sticks carry every link force. The one-way direction, the gain and the delay of each link come from a sensor, electronics and a piezo stage (a "follower"); 36 of them. The passive comparison is there: with plain sticks the error is 100 %. | **met** (as the owner decided) | Lab `isolation-sweep`: isolation 0.9 gives 28.6 %, 0 gives 100 %. Parts list from my probe `p1.ts` |
| 6 | "a contraption that can be made in real-world" | A full parts list with real sizes, 666 limit checks (stress, buckling, resonance, stroke, damper), a build sheet as CSV. All checks pass at the default. But see 3.7: sub-nanometre sensing, tight wire tolerance, non-stock wire sizes, and real effects left out of the model. | **cannot be verified** (no hardware; the model's own numbers show a hard build) | Probes `p1.ts`, `p4.ts`, `p7.mts`; `build-sheet.csv`; lab `tolerance-monte-carlo` |
| 7 | "Both, switchable" (one mass per population, and one resonator per region) | Both exist and switch. The reduced variant misses 97 % of the response between regions and recovers none of the planted effect. It was never judged against a threshold. | **met under a looser reading** (the switch is there; the second machine does not do the job) | Lab `reduced-variant`; my probe `p6.mts`; shot `i-stale-measure-reduced.png` (header "0 failed, all met") |
| 8 | "Own reference + loader slot" for SPM files | Own reference in TypeScript, plus a second independent version in Python (numpy). They agree to 13 digits. A loader for SPM `.mat` files exists, also in the viewer. It was tested only on files the project wrote itself. | **met** (equality with SPM25 is unverified, and every report says so) | Oracle self-check: 58 of 58 ok. `README.md`, test `t4-spm-files` skipped with the text "UNVERIFIED" |
| 9 | Viewer: "sliders for nodes" | "Regions (nodes)" from 2 to 8. The machine is rebuilt truly each time (parts count, checks, error all change). With the default sticks, 6 to 8 regions fail a stick-resonance check; with 0.7 mm sticks 8 regions pass. | **met** | Typed 2 to 8 in the browser; probe `p2.ts`, `p3.ts`; shots `b-regions-2.png`, `b-regions-8.png` |
| 10 | Viewer: sliders for "stick thickness" | Slider 0.1 to 3 mm. It re-sizes the machine and tells the truth: "N failed" or "cannot be built" with a reason. With all else at default only 0.6 to 0.8 mm passes every check. Thicker sticks work if the mass is raised too (1.2 mm with 100 g passes). | **met** (the usable window is narrow; the viewer says so) | Probe `p2.ts`, `p3.ts`; shots `b-stick-0.1.png` to `b-stick-3.png` |
| 11 | Viewer: "other useful options you can think of" | 42 controls: link pattern, delay model, variant, mass, time scale, material, stick length, follower bandwidth, isolation, tolerance, rig settings, view options. Table editor with presets, import, export. | **met** | `src/viewer/controls/registry.ts`; project test VP1 (all controls change something) passed in my run: 32 of 32 Playwright tests |
| 12 | Viewer: "a way for testing the computation itself" | A test panel with 15 scenarios, "Fit back on the current design", and "Measure on the rig". The scenarios run at fixed built-in conditions, not at the sliders; the panel says so in plain words. | **met** | Shots `d-tests.png`, `d-fit-*.png` |
| 13 | Viewer: "a way to view the physical datas" | Overview tiles, list of limit checks, vibration modes, a table per stick (size, stiffness, force, stress, margins), a table per follower (gain, stroke, force, power), time traces, transfer sweep, build sheet. | **met** | Shots `e-physical-tab-*.png`, `f-build.png` |
| 14 | "complete the grand plan that defines the contract for each sub category", planners, implementers, reviewers; "stay communicative"; one commit per sub-category; spike first; tests locked first; machine in two gates | All present in the repo history. Test commits come before build commits, and no build commit touched `tests/acceptance/`. Key decisions D1 to D3 were sent to the owner. | **met** | `git log --format='%h %s' -- sim/tests/acceptance` (six "Add locked acceptance tests" commits only); `git show --stat` of the seven build commits shows no file under `tests/acceptance` |
| 15 | D2: "judge calibrated, show both numbers" | Both numbers are shown in the lab report and in `ACCEPTANCE.md`. | **met** | Lab `e3b.max-deviation` 0.022 (calibrated), `e3b.raw.max-deviation` 0.101 (uncalibrated) |
| 16 | D3: "keep the precision default" | Kept. | **met** | Default design, probe `p1.ts` |

---

## 3. Where a need or a criterion was reinterpreted, narrowed or loosened

For each: the owner's words, the reading that was used, where it came in, whether the owner agreed, and what the owner gets.

### 3.1 The model the machine plays (owner agreed, but on an older figure)

- Owner's words: "checked against a digital DCM prediction". The repo's own goal (L5) says the physical result should match the archived fitted spectra and the 12 gains per recording.
- Reading used: the machine is judged against its own lag delay model, not SPM's.
- Where: decision D1, 12-17. The owner answered "let's do a".
- Was the owner given a fair picture? **Not fully, as far as the record shows.** The grand plan frozen at 00:55 (commit `981c5b8`, whose message says it comes after decision D1) says: "A machine with lagging followers is 18% away from it." At 02:02 (commit `d18b22a`) this line became "**38% away from it**", with the note that the 18 % was for a different machine (lighter dampers). The decision table has no entry that puts the 38 % to the owner.
- What the owner gets: a machine whose gains are not comparable with the paper's. The project's own control shows it: the machine, fitting data made with SPM's delays, returns **-0.20** for a planted **+0.338**, with 5 gains stuck at their limit. My own probe gave a largest gain error of 2.27 log units. To compare with the paper, all recordings would have to be fitted again under the lag model.
- Stated to the owner's eye? Yes, and well: a yellow banner on every viewer screen, the build sheet, and `ACCEPTANCE.md` 4.2.2.

### 3.2 The imperfect-parts test (owner agreed)

- First bar (commit `981c5b8`): "with 1% stiffness scatter, within +- 0.12 over 8 seeds".
- During planning the uncalibrated result was measured at 0.13 to 0.19, a miss. The bar was changed to "judged after a one-time calibration". The owner agreed (D2) and asked for both numbers. Both are shown.
- My check: calibrated holds on other seeds (0.016, 0.019, 0.022). Uncalibrated passes on seeds 1 to 8 (0.101) but **fails on seeds 11 to 18 (0.188; 7 of 8 in band)**. So the calibration is truly needed. `ACCEPTANCE.md` 4.3.4 already warns that the uncalibrated pass rests on one seed set.
- Note for the owner: the calibration compares the machine with the digital reference at one table. So the machine needs the digital model once per machine. That is fair, and it is stated.

### 3.3 "Recovers the table" became "recovers 12 gains, all else known" (not put to the owner)

- Owner's words: "a fitting loop that recovers the table from spectra".
- Reading used: only the 12 between-region gains are unknown. Every other value is fixed at its true value on both sides. The paper's fit has about 179 unknowns.
- Where: experiment plan. Stated in `ACCEPTANCE.md` 4.2.6 ("Recovery numbers are optimistic compared with the paper's fits").
- Owner agreed? Not in the decision table.
- What the owner gets: proof that the machine can stand in for the model inside a small fit. Not proof that it can do the paper's fit. Also, the time constants are mechanical (mass and rod length), so they could not be fitted at run time as SPM does.
- The fit method is also simpler than SPM's (no "free energy" score, which the paper's later stage uses). Stated in the code, not in the owner-facing reports.

### 3.4 "From spectra" became "from noise-free spectra of the same model" (not put to the owner)

- Reading used: the target spectra are computed exactly by the lag reference. No noise, no model mismatch.
- What I measured:
  - Same model, hidden gains of my own, start from the prior: largest error 0.012 to 0.019 log units. Also with the time-simulated rig. **This part truly works.**
  - Target = a 120 s noise measurement (the EEG-like case), in the viewer: largest error **0.60**, and the fit is as unsure after the data as before (spread 0.23 to 0.24). The same happens with the digital reference in the loop, so this is a limit of the data, not of the machine. The viewer says so.
  - Target from a model that differs by only 2 % (pure delays instead of lags): largest error **0.32**.
  - The paper's effect (+0.338) moves the spectra by only **0.13 %**. At the default table, the response between regions is about 1 % of a region's own response.
- The rig can only be used inside a fit with a known test signal, one region at a time. With a random drive a fit would need more than ten million averages. Stated in `ACCEPTANCE.md` 4.2.5: "the machine replaces the model evaluation inside a fit, not the data."
- Owner agreed? Not in the decision table. It is stated honestly in the acceptance report.

### 3.5 The reduced variant was made "report only" from the start (not put to the owner as "may not work")

- Owner's words: "Both, switchable".
- Reading used: criterion M5, "error reported as a number; no threshold" (first plan, commit `981c5b8`). The addendum (E4) adds that the machine unit may pass its gate even if the reduced variant is "unfinished or wrong".
- Owner agreed? The owner accepted "the reduced variant last" in the review order. The decision table has no entry that the variant may fail to work.
- What the owner gets: a second machine with 4 masses and 6 followers that gets each region's own response within 11 %, but the response **between** regions is 97 % wrong, and it recovers nothing of the planted effect. My probe: forward paths are 33 % off; backward paths are 98 % off and three times too weak. One resonator per region cannot shape both.
- Stated? Yes in `ACCEPTANCE.md` 4.2.11 and in a check message in the viewer. But the viewer header reads "Machine vs reference 11.6 %", "0 failed, all met", "ready" (see fault 4.1).

### 3.6 What "1 % stiffness scatter" means (not put to the owner)

- Reading used (experiment plan D12): stick diameter scatter 0.25 % (stiffness goes with the 4th power), damper 1 %, **masses exact**. The tolerance model has no error on follower gain, sensor scale, stick length or joints.
- Effect: the tolerance results are kinder than a real build would be. The followers set every gain of the table, so a follower gain error enters the result directly. It is not in the model.

### 3.7 "Can be made in the real world" became "passes the simulator's own limit checks" (partly put to the owner as D3)

The owner set no workshop constraint and agreed to "keep the precision default" (D3). Within that, what the model itself says:

- Motion: 2 micrometres rms. Sensing: the default rig assumes **40 picometres** rms noise on 16 channels.
- The reports say the planted effect stays measurable up to 1.5 nm of sensor noise. That figure is a linear estimate, not a fit. **I ran the fit:** at 0.4 nm the error of the recovered effect is up to 0.07; at 1.5 nm the fit returns nothing (error 0.27 to 0.39 on a 0.338 effect). So the real need is a few tenths of a nanometre, with the default record length. Longer records would relax it.
- Wire: to pass uncalibrated, diameters must hold to 0.25 % (0.7 micrometres on a 0.28 mm wire). At 2 % stiffness scatter, half the machines miss even the wide band. Link sticks have non-stock diameters (0.209, 0.24, 0.292, 0.336, 0.48, 0.673, 0.8 mm).
- Not simulated at all: joint friction and play at the stick ends (the build sheet says "eyelets"; at 2 micrometres of travel this matters), piezo hysteresis and noise, sensor noise inside the follower loops, floor vibration, temperature, air. The machine plan lists the first group as a known risk and says "State this in the viewer's physical panel". I did not find that statement in the viewer.
- Speed: the machine runs at half of real time. One pair of fits with the rig took 38 measurements = 30 minutes of machine time. The digital reference does one evaluation in about 1 ms. Speed was not an explicit need of the owner for this prototype, but the purpose of the project is to take over a heavy step, so the owner should know.
- The build sheet has parts and sizes but no positions (only an angle per rod). It is a parts list, not yet a drawing.

### 3.8 Smaller movements

| What | First wording | Final wording | Comment |
|---|---|---|---|
| E4 (control with SPM data) | spike got "+0.07" | "must miss"; got -0.20 | Honest. The control fails as it should. `ACCEPTANCE.md` 4.3.3 notes the difference |
| E5 (coupling off) | "followers off: coherence below 0.05" | adds "with all gains at +2, coherence at least 0.2" | Made stricter, because the first wording would pass trivially. Honest. It also reveals that at the default table the regions are almost uncoupled (coherence 0.015) |
| T2 | "pure vs spm 0.174" | "all-terms-delayed vs spm 0.174 ... not the contract models" | A label fix after the acceptance review. Thresholds unchanged |
| E2 (fit parity) | "within 0.01 of the reference" | same | Passes at 9e-12 because the idealised machine is, by construction, the same equation as the reference. It proves the mapping, not the physics. `ACCEPTANCE.md` section 3 step 2 says so. The error against the truth (0.026) is five times what the plan expected and is only reported |
| M3 (1 % error) | realistic default, "no tolerance" | same | Holds only without tolerance. With 1 % scatter the error is 1.79 %. Stated in 4.2.8 |
| Scenarios in the viewer | viewer plan asked to run them at the current design | refused (addendum B); "Fit back" and "Measure" act on the current design instead | Fair replacement, stated on screen |
| Channels | paper uses 8 modes | default plays 4 channels | Minor. A synthetic sensor mapping exists as an extra |

I found no threshold that was set from the product's own output after the fact, other than the E3 change that the owner agreed to. The locked tests were not edited after locking.

---

## 4. Correctness faults found

None of these is in the physics or the mathematics. Ranked by weight.

1. **The viewer header presents the reduced variant as healthy.** With variant = reduced the header shows "Machine vs reference 11.6 %", "Limits 0 failed, all met", status "ready". The same screen's check list says "It does not reproduce between-region coupling (off-diagonal error 0.971)", marked "ok". A reader of the header is misled. Evidence: shot `i-stale-measure-reduced.png`; `src/machine/mapping/reduced/index.ts` lines 34 to 51 (both checks are always `ok: true`).
2. **The stated sensor-noise limit (1.5 nm) is not supported by the product's own fit.** See 3.7. Evidence: my probe `p7.mts` output; `src/experiment/scenarios/rigInTheLoop.ts` lines 76 to 90 (the figure is computed from a linear sensitivity, no fit is run).
3. **A rig measurement stays on screen after the design changes, with no mark that it is old.** I measured on the full machine, switched to the reduced variant, and the green "Rig measurement" curve and the text "Measured in 1056 ms" stayed. The curve still follows the old machine. Evidence: shot `i-stale-measure-reduced.png`.
4. **A design with failed limit checks still shows status "ready".** Example: 6 regions, or 0.9 mm sticks. The header does show "2 failed" in red, so this is a wording issue. Evidence: shots `b-regions-8.png`, `b-stick-0.9.png`.
5. **Typing a gain above 2 is cut to 2 without a message.** Evidence: my viewer run, typed 5 in A2[3<-4], value became 2.
6. **Modes panel text is wrong.** It says "N that the model wants (one per population)" where N is all non-parasitic modes (35 at the default), but there are 16 populations. Evidence: `src/viewer/panels/physical/index.ts` line 339; shot `e-physical-tab-modes.png`.
7. **`ACCEPTANCE.md` miscounts the lab verdicts.** It says "7 judged scenarios PASS, 8 report-only". The committed lab report and my run both show 8 PASS and 7 report-only.
8. **The follower-bandwidth curve is not smooth** (100 Hz is better than 200 Hz). The project found this itself (`ACCEPTANCE.md` 4.3.2) and left it unexplained. Report-only.

Things I checked and found correct: rod stiffness against the beam formula; damper vane mass; units in the build sheet; the count of parts; that every viewer number I compared matches a direct call to the machine code; that the fit does not see the truth (I supplied my own hidden values and my own random numbers).

---

## 5. What I checked myself, and what I did not

Scratch files are under `/tmp/claude-1000/s/041116037950/scratchpad/final-review/` (logs in the top folder, scripts in `probes/`, screenshots in `shots/`). This folder is temporary. The commands below reproduce the results.

**Ran myself**

| Check | Command (in `sim/`) | Result |
|---|---|---|
| Whole check | `SIM_SLOW=1 npm run check` | exit 0; 1637 tests passed, 2 skipped (no SPM file; live oracle) |
| Lab | `npm run lab -- all --out <scratch>` | exit 0; 8 PASS, 7 report-only; same numbers as `docs/lab-report.md` |
| Oracle | `PYTHONDONTWRITEBYTECODE=1 uv run python -m dcm_oracle.selfcheck` (in `oracle/`) | 58 of 58 ok |
| Project's browser tests | `SIM_PORT=4190 npx playwright test` against my own build | 32 of 32 passed |
| E3 on other seeds | `npm run lab -- e3-planted-difference --seed N` for N = 2, 3, 11 | calibrated 0.022, 0.016, 0.019; uncalibrated 0.101, 0.101, **0.188** |
| Default design dump | probe `p1.ts` | 16 masses, 164 sticks, 36 followers, 666 checks, 0 failed |
| One control at a time | probe `p2.ts` | windows in rows 9 and 10 of section 2; of the time scales I tried (1, 2, 5 and up) only 2 passes every check |
| Combined changes | probe `p3.ts` | other buildable points exist (thicker sticks with heavier masses) |
| Fit with my own hidden gains | probe `p5.mts` | same model: 0.012 to 0.019; SPM data: 2.27; 2 % model gap: 0.32 |
| Reduced variant, path by path | probe `p6.mts` | forward paths 33 % off, backward paths 98 % off |
| Sensor noise against real fits | probe `p7.mts` | fine at 0.04 nm; up to 0.07 at 0.4 nm; no recovery at 1.5 nm |
| Viewer as a user | probes `v1.mts` to `v7.mts` (Playwright, real backend) | every panel works; no console error; findings in sections 2 and 4 |
| History of the bars | `git log -p -- sim/docs/GRAND_PLAN.md` | movements in section 3 |
| Locked tests untouched | `git log -- sim/tests/acceptance`, `git show --stat` of each build commit | only the six "Add locked acceptance tests" commits touch them |

**Did not check (unchecked)**

- Equality of the reference with SPM25 itself. No SPM file is in the repo. Both the TypeScript reference and the Python oracle were written by this project. The model constants agree with what I know of SPM's source, but I could not compare with SPM here.
- What exactly was shown to the owner when D1, D2 and D3 were asked. I have only the decision table in `OWNER_BRIEF.md` and the plan history.
- Anything about a real build. There is no hardware.
- The 60 screenshots in `docs/screenshots/` one by one. I made my own instead.
- The viewer on a phone-size screen beyond the project's own tests.
- Whether a better reduced variant is possible. I only showed where the present one fails.

---

## 6. What I would put in front of the owner as decisions

1. **Confirm D1 with the real figure.** The machine's delay model is 38 % away from SPM's, not 18 %. Consequence: results cannot be checked against the paper's archive, and the machine cannot fit SPM-made data. Options: accept and plan a refit of the recordings under the lag model; or ask for work on a machine closer to SPM's delays (the spike's lighter-damper idea reached 18 %).
2. **Decide what "both variants" must mean.** The one-resonator-per-region machine does not carry the coupling between regions. Accept it as a shown dead end, or ask for a reduced design that works (for example more than one resonator per region).
3. **Decide what "fit back" must prove before hardware.** Today: 12 gains, all else known, noise-free data from the same model. Open: more unknowns, a small model mismatch (2 % already costs 0.3 log units), and spectra from a real recording.
4. **Decide if a precision instrument is acceptable.** Sub-nanometre sensing on 16 channels, 36 piezo stages, wire to 0.25 % or a calibration step, 2 micrometres of motion, half real-time speed, about 30 minutes of machine time per pair of fits. If not, set a workshop constraint now; the sliders show that coarser design points exist (heavier masses, thicker sticks), but their cost in accuracy is not yet mapped.
5. **Ask for the real-world effects that are missing from the model** before trusting the tolerance numbers: follower gain error, sensor noise inside the follower loops, joints, floor vibration, temperature.
6. **Supply SPM25 `DCM_*.mat` files** so the one unverified link (the reference against SPM itself) can be closed. The test is ready and runs without change.
7. **Small fixes** (section 4): header for the reduced variant; the 1.5 nm claim; the stale rig curve; "ready" with failed limits; the silent clamp; two text slips.

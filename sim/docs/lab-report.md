# Lab report

> Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.

Command: `lab all` · seed 1

| Scenario | Title | Result | Seconds |
|---|---|---|---|
| forward-match | Forward match: reference, idealised machine, realistic machine | PASS | 0.5 |
| spm-gap | Standing gap to SPM's delay operator | report only | 0.2 |
| e1-record-convergence | E1: measured spectra converge as the record grows | PASS | 30.5 |
| e2-fit-parity | E2: the machine in the loop recovers what the reference in the loop recovers | PASS | 0.5 |
| e3-planted-difference | E3: a planted +0.338 on A{2} 4→3 is recovered | PASS | 1.9 |
| e4-negative-controls | E4: controls that must fail (pass = both controls failed as they must) | PASS | 0.4 |
| e5-coupling-off | E5: with the extrinsic followers off, regions are not coherent | PASS | 5.8 |
| e6-identifiability | E6: how well the spectra determine the gains | report only | 0.2 |
| isolation-sweep | Powered against passive links | PASS | 0.6 |
| follower-bandwidth-sweep | Follower bandwidth sweep | report only | 0.6 |
| tolerance-monte-carlo | Tolerance Monte Carlo | report only | 4.1 |
| record-length-sweep | Record length sweep: what a fit would need with a random drive | report only | 10.6 |
| reduced-variant | Error of the one-resonator-per-region machine | report only | 0.3 |
| calibration | What the reference-point calibration does | report only | 0.2 |
| rig-in-the-loop | A fit with the measured rig in the loop | PASS | 15.1 |

## Forward match: reference, idealised machine, realistic machine

Scenario `forward-match`: **PASS** in 0.5 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| fm.idealised.transfer-error.lag | Idealised machine against the reference, transfer, lag (largest of 3 knob settings) | 2.779e-15 |  | <= 0.000001 | yes |
| fm.idealised.transfer-error.none | Idealised machine against the reference, transfer, none (largest of 3 knob settings) | 2.373e-15 |  | <= 0.000001 | yes |
| fm.realistic.transfer-error.lag | Realistic machine against the reference, transfer, lag, prior means | 0.00343 |  | <= 0.01 | yes |
| fm.realistic.failed-checks | Limit checks of the realistic machine that fail | 0 | count | <= 0 | yes |
| fm.realistic.csd-error.lag | Realistic machine against the reference, CSD, prior means | 0.002804 |  |  |  |
| fm.idealised.csd-error.lag | Idealised machine against the reference, CSD, prior means | 2.974e-15 |  |  |  |
| fm.signal-share | Signal share of the CSD norm, \|T diag(Gu) T^H\| / \|S\|, reference at prior means | 0.8793 |  |  |  |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- Plant evaluations (CSD runs): 7.

Series:

- `fm.spectrum.reference` (42 points)
- `fm.spectrum.idealised` (42 points)
- `fm.spectrum.realistic` (42 points)
- `fm.error-by-frequency` (42 points)

## Standing gap to SPM's delay operator

Scenario `spm-gap`: **report only** in 0.2 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| gap.lag-vs-spm | Transfer gap, lag model against SPM's operator | 0.3789 |  |  |  |
| gap.none-vs-spm | Transfer gap, no delays against SPM's operator | 0.2886 |  |  |  |
| gap.pure-vs-spm | Transfer gap, pure delays against SPM's operator | 0.3724 |  |  |  |
| gap.lag-vs-pure | Transfer gap, lag model against pure delays | 0.02101 |  |  |  |
| gap.lag-vs-none | Transfer gap, lag model against no delays | 0.196 |  |  |  |
| gap.spm-first-order-vs-spm | Transfer gap, SPM's operator to first order against the full operator | 0.1879 |  |  |  |
| gap.all-delayed-vs-spm | Transfer gap, every term delayed (self terms too) against SPM's operator | 0.1739 |  |  |  |
| gap.csd.lag-vs-spm | CSD gap, lag model against SPM's operator, prior means | 0.2692 |  |  |  |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- The frozen lag model has instant self terms; under it the machine is about 38% from SPM's delay operator and about 2% from pure delays. The spike's earlier 18% was for a machine with lighter dampers that imitate SPM's 1 ms delay on each population's own term; the diagnostic variants gap.spm-first-order-vs-spm and gap.all-delayed-vs-spm (self terms delayed too) show gaps of that size. Results are not comparable with the paper's SPM gains.
- Plant evaluations (CSD runs): 2.

Series:

- `gap.by-frequency` (42 points)

## E1: measured spectra converge as the record grows

Scenario `e1-record-convergence`: **PASS** in 30.5 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| e1.error.16 | Welch error against the analytic CSD, 16 s record (mean of 2) | 0.4704 |  |  |  |
| e1.mar.error.16 | MAR(8) error against the analytic CSD, 16 s record (mean of 2) | 0.4431 |  |  |  |
| e1.error.64 | Welch error against the analytic CSD, 64 s record (mean of 2) | 0.2168 |  |  |  |
| e1.mar.error.64 | MAR(8) error against the analytic CSD, 64 s record (mean of 2) | 0.2964 |  |  |  |
| e1.error.256 | Welch error against the analytic CSD, 256 s record (mean of 2) | 0.1105 |  |  |  |
| e1.mar.error.256 | MAR(8) error against the analytic CSD, 256 s record (mean of 2) | 0.2839 |  |  |  |
| e1.error.1024 | Welch error against the analytic CSD, 1024 s record (mean of 2) | 0.05564 |  |  |  |
| e1.mar.error.1024 | MAR(8) error against the analytic CSD, 1024 s record (mean of 2) | 0.2694 |  |  |  |
| e1.slope | Slope of ln(error) against ln(effective averages) | -0.5038 |  |  |  |
| e1.slope-deviation | \|slope + 0.5\| | 0.003809 |  | <= 0.1 | yes |
| e1.error-longest | Welch error at the longest record (1024 s) | 0.05564 |  | <= 0.08 | yes |
| e1.effective-averages-longest | Effective averages at the longest record (1024 s) | 968.3 | count |  |  |
| e1.measured-over-predicted | Measured over predicted Welch error at 1024 s | 0.99 |  |  |  |
| e1.mar.error-longest | MAR(8) error at the longest record (1024 s): bias, not noise | 0.2694 |  |  |  |
| e1.multisine-floor | Multisine rig (12 s, no sensor noise) against the analytic CSD | 4.448e-9 |  | <= 0.002 | yes |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- Rig runs: 17; simulated 5492 s of model time; analytic plant evaluations: 1.
- MAR is the EEG pipeline's estimator (order 8, 2 s windows); its error is a bias of the method and does not fall with the record length.

Series:

- `e1.welch` (4 points)
- `e1.mar` (4 points)
- `e1.sqrt-law` (4 points)

## E2: the machine in the loop recovers what the reference in the loop recovers

Scenario `e2-fit-parity`: **PASS** in 0.5 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| e2.max-knob-difference | Largest knob difference, machine in the loop against reference in the loop | 9.448e-12 | log units | <= 0.01 | yes |
| e2.reference.max-error-vs-truth | Largest knob error against truth, reference in the loop | 0.02622 | log units |  |  |
| e2.machine.max-error-vs-truth | Largest knob error against truth, machine in the loop | 0.02622 | log units |  |  |
| e2.reference.evaluations | Plant evaluations per fit, reference in the loop (mean) | 74.67 | count |  |  |
| e2.machine.evaluations | Plant evaluations per fit, machine in the loop (mean) | 78.67 | count |  |  |
| e2.max-residual | Largest relative residual of the six fits | 0.00006064 |  |  |  |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- Knobs in order: A1[4<-1], A1[4<-2], A1[3<-4], A2[4<-1], A2[4<-2], A2[3<-4], A3[4<-3], A3[1<-4], A3[2<-4], A4[4<-3], A4[1<-4], A4[2<-4].
- Plant evaluations (CSD runs, fits only): 460; plus 3 reference evaluations to make the targets.

Series:

- `e2.gains.true` (12 points)
- `e2.gains.recovered.reference` (12 points)
- `e2.gains.recovered.machine` (12 points)
- `e2.gains.sd` (12 points)

## E3: a planted +0.338 on A{2} 4→3 is recovered

Scenario `e3-planted-difference`: **PASS** in 1.9 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| e3a.deviation | \|recovered difference - 0.338\|, realistic machine, uncalibrated | 0.00103 | log units | <= 0.05 | yes |
| e3a.recovered-difference | Recovered difference, realistic machine, uncalibrated | 0.337 | log units |  |  |
| e3a.calibrated.deviation | \|recovered difference - 0.338\|, realistic machine, calibrated (targets at truthVector(seed)) | 0.002463 | log units |  |  |
| e3a.calibrated.recovered-difference | Recovered difference, realistic machine, calibrated | 0.3355 | log units |  |  |
| e3a.transfer-error | Realistic machine against the reference, transfer, prior means | 0.00343 |  |  |  |
| e3a.residual | Relative residual of the uncalibrated base fit | 0.002786 |  |  |  |
| e3a.deviation.noise-0.01 | \|recovered difference - 0.338\|, uncalibrated, fit noise 0.01 | 0.03979 | log units |  |  |
| e3a.deviation.noise-0.001 | \|recovered difference - 0.338\|, uncalibrated, fit noise 0.001 | 0.002687 | log units |  |  |
| e3b.max-deviation | Largest \|recovered difference - 0.338\| over 8 seeds, 1% scatter, calibrated | 0.02244 | log units | <= 0.12 | yes |
| e3b.mean-difference | Mean recovered difference, calibrated | 0.3322 | log units |  |  |
| e3b.sd-difference | Sd of the recovered difference, calibrated | 0.009179 | log units |  |  |
| e3b.raw.max-deviation | Largest \|recovered difference - 0.338\|, same seeds, raw | 0.1009 | log units |  |  |
| e3b.raw.mean-difference | Mean recovered difference, raw | 0.3223 | log units |  |  |
| e3b.raw.sd-difference | Sd of the recovered difference, raw | 0.05496 | log units |  |  |
| e3b.raw.in-band-count | Seeds within 0.338 +- 0.12, raw | 8 | count |  |  |
| e3b.transfer-error-mean | Scattered machine against the reference, transfer, prior means (mean over seeds) | 0.01791 |  |  |  |
| e3b.correction-norm-mean | Calibration correction \|Delta\| / \|reference\| (mean over seeds) | 0.02479 |  |  |  |
| e3b.unit-stiffness-scatter | Effective per-unit suspension stiffness scatter (RMS over 128 units) | 0.01041 | relative |  |  |
| e3.evaluations | Plant evaluations (CSD runs) in total | 2962 | count |  |  |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- Part (b) is judged calibrated (owner decision D2, 2026-12-17); the raw numbers for the same seeds are reported beside it. The calibration measures each machine once at the default table (prior means), which differs from every target's truth.
- "1% stiffness scatter" = rod diameter 0.25% (one draw per unit and per link stick), damper 1%, exact masses.
- Plant evaluations (CSD runs): 2962; plus 21 reference evaluations for the calibration reference and the targets.

Series:

- `e3b.raw` (8 points)
- `e3b.calibrated` (8 points)
- `e3b.band.low` (8 points)
- `e3b.band.high` (8 points)

## E4: controls that must fail (pass = both controls failed as they must)

Scenario `e4-negative-controls`: **PASS** in 0.4 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| e4.passive.residual | Relative residual of the base fit, passive control (must be large) | 0.874 |  | >= 0.1 | yes |
| e4.passive.deviation | \|recovered difference - 0.338\|, passive control (must miss) | 0.338 | log units | >= 0.05 | yes |
| e4.passive.recovered-difference | Recovered difference, passive control | 0 | log units |  |  |
| e4.passive.knobs-at-bound | Knobs at a bound after the base fit, passive control | 0 | count |  |  |
| e4.passive.converged | Base fit converged (1) or not (0), passive control | 1 |  |  |  |
| e4.passive.evaluations | Plant evaluations of the two fits, passive control | 14 | count |  |  |
| e4.spm.residual | Relative residual of the base fit, spm control (must be large) | 0.2674 |  | >= 0.1 | yes |
| e4.spm.deviation | \|recovered difference - 0.338\|, spm control (must miss) | 0.5393 | log units | >= 0.05 | yes |
| e4.spm.recovered-difference | Recovered difference, spm control | -0.2013 | log units |  |  |
| e4.spm.knobs-at-bound | Knobs at a bound after the base fit, spm control | 5 | count |  |  |
| e4.spm.converged | Base fit converged (1) or not (0), spm control | 1 |  |  |  |
| e4.spm.evaluations | Plant evaluations of the two fits, spm control | 677 | count |  |  |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- pass = true means that both controls failed as they must: the machine cannot reproduce the data and misses the planted difference.
- Expected (addendum F12): a recovered difference near 0, not the spike's +0.07 (that was for a machine with trimmed dampers); the criterion is only that it misses.
- Plant evaluations (CSD runs): 691; plus 4 reference evaluations to make the targets.

Series:

- `e4.gains.true` (12 points)
- `e4.passive.gains.recovered` (12 points)
- `e4.spm.gains.recovered` (12 points)

## E5: with the extrinsic followers off, regions are not coherent

Scenario `e5-coupling-off`: **PASS** in 5.8 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| e5.knobs-clamped | Machine plant clamps -32 (1) or stores it (0) | 0 |  | <= 0 | yes |
| e5.off.max-coherence | Largest coherence between regions, extrinsic followers off, noise drive 400 s, Welch | 0.01628 |  | <= 0.05 | yes |
| e5.off.max-coherence-multisine | Largest coherence between regions, extrinsic followers off, multisine rig | 2.534e-7 |  | <= 0.05 | yes |
| e5.on.max-coherence | Largest coherence between regions, all extrinsic gains at +2, multisine rig | 0.5226 |  | >= 0.2 | yes |
| e5.prior.max-coherence | Largest coherence between regions, prior gains, multisine rig | 0.01465 |  |  |  |
| e5.off.crosstalk | Largest cross-region transfer over largest own-region transfer, followers off | 0.0002835 |  |  |  |
| e5.off.effective-averages | Effective Welch averages of the off-state noise record | 378 | count |  |  |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- The on state has all extrinsic gains at +2: at prior gains the regions are already nearly incoherent, so the criterion as first worded would pass trivially (plan D11).
- Followers off means the extrinsic followers (knobs at -32, SPM's 'absent'); the intrinsic followers stay on, or no drive would reach the output populations.
- Rig seeds: multisine 1, noise record 2 (run seed 1).
- Sensor noise 0.00004 model volts RMS = 40.0 pm at 0.000001 m per model volt.
- Rig runs: 5; simulated 450 s of model time; analytic plant evaluations: 0.

Series:

- `e5.coherence.on` (42 points)
- `e5.coherence.off` (42 points)
- `e5.coherence.off-multisine` (42 points)
- `e5.coherence.prior` (42 points)

## E6: how well the spectra determine the gains

Scenario `e6-identifiability`: **report only** in 0.2 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| e6.reference.sv-max | Largest singular value, reference | 0.05967 |  |  |  |
| e6.reference.sv-min | Smallest singular value, reference | 0.002997 |  |  |  |
| e6.reference.condition | Condition number (largest over smallest), reference | 19.91 |  |  |  |
| e6.reference.planted-sd | Posterior sd of A2[3<-4] at fit noise 0.003, reference | 0.0374 | log units |  |  |
| e6.idealised.sv-max | Largest singular value, idealised | 0.05967 |  |  |  |
| e6.idealised.sv-min | Smallest singular value, idealised | 0.002997 |  |  |  |
| e6.idealised.condition | Condition number (largest over smallest), idealised | 19.91 |  |  |  |
| e6.idealised.planted-sd | Posterior sd of A2[3<-4] at fit noise 0.003, idealised | 0.0374 | log units |  |  |
| e6.realistic.sv-max | Largest singular value, realistic | 0.05977 |  |  |  |
| e6.realistic.sv-min | Smallest singular value, realistic | 0.003008 |  |  |  |
| e6.realistic.condition | Condition number (largest over smallest), realistic | 19.87 |  |  |  |
| e6.realistic.planted-sd | Posterior sd of A2[3<-4] at fit noise 0.003, realistic | 0.03729 | log units |  |  |
| e6.idealised.sv-max-relative-difference | Largest relative difference of the singular values, idealised machine against the reference | 3.41e-10 |  |  |  |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- Knobs in order: A1[4<-1], A1[4<-2], A1[3<-4], A2[4<-1], A2[4<-2], A2[3<-4], A3[4<-3], A3[1<-4], A3[2<-4], A4[4<-3], A4[1<-4], A4[2<-4].
- Sensitivity: d hvec(CSD) / d knob divided by |hvec(CSD)|, central differences with step 1e-4 at the prior means.
- Plant evaluations (CSD runs): 75.

Series:

- `e6.reference.singular-values` (12 points)
- `e6.idealised.singular-values` (12 points)
- `e6.realistic.singular-values` (12 points)
- `e6.reference.weakest-direction` (12 points)

## Powered against passive links

Scenario `isolation-sweep`: **PASS** in 0.6 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| iso.1.recovered-difference | Recovered planted difference, isolation 1 | 0.3336 | log units |  |  |
| iso.1.residual | Relative residual of the base fit, isolation 1 | 0.00005796 |  |  |  |
| iso.0.99.transfer-error | Transfer error against the powered machine, isolation 0.99 | 0.07908 |  |  |  |
| iso.0.99.recovered-difference | Recovered planted difference, isolation 0.99 | 0.08192 | log units |  |  |
| iso.0.99.residual | Relative residual of the base fit, isolation 0.99 | 0.1155 |  |  |  |
| iso.0.9.transfer-error | Transfer error against the powered machine, isolation 0.9 | 0.286 |  | >= 0.2 | yes |
| iso.0.9.recovered-difference | Recovered planted difference, isolation 0.9 | 0 | log units |  |  |
| iso.0.9.residual | Relative residual of the base fit, isolation 0.9 | 0.2914 |  |  |  |
| iso.0.5.transfer-error | Transfer error against the powered machine, isolation 0.5 | 0.7374 |  |  |  |
| iso.0.5.recovered-difference | Recovered planted difference, isolation 0.5 | 0 | log units |  |  |
| iso.0.5.residual | Relative residual of the base fit, isolation 0.5 | 0.7946 |  |  |  |
| iso.0.transfer-error | Transfer error against the powered machine, isolation 0 | 1.003 |  | >= 0.8 | yes |
| iso.0.recovered-difference | Recovered planted difference, isolation 0 | 0 | log units |  |  |
| iso.0.residual | Relative residual of the base fit, isolation 0 | 0.8752 |  |  |  |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- Targets for the fits: lag reference at truthVector(seed + 100) and the same plus 0.338 on A2[3<-4] (addendum F1).
- Plant evaluations (CSD runs): 1432; plus 2 reference evaluations to make the targets.

Series:

- `iso.transfer-error` (5 points)
- `iso.recovered-difference` (5 points)

## Follower bandwidth sweep

Scenario `follower-bandwidth-sweep`: **report only** in 0.6 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| bw.50.transfer-error | Transfer error against the lag reference, follower bandwidth 50 Hz | 0.1101 |  |  |  |
| bw.100.transfer-error | Transfer error against the lag reference, follower bandwidth 100 Hz | 0.008385 |  |  |  |
| bw.200.transfer-error | Transfer error against the lag reference, follower bandwidth 200 Hz | 0.01147 |  |  |  |
| bw.200.deviation-raw | \|recovered difference - 0.338\|, uncalibrated, 200 Hz | 0.01987 | log units |  |  |
| bw.200.deviation-calibrated | \|recovered difference - 0.338\|, calibrated, 200 Hz | 0.005673 | log units |  |  |
| bw.500.transfer-error | Transfer error against the lag reference, follower bandwidth 500 Hz | 0.007201 |  |  |  |
| bw.1000.transfer-error | Transfer error against the lag reference, follower bandwidth 1000 Hz | 0.004797 |  |  |  |
| bw.1000.deviation-raw | \|recovered difference - 0.338\|, uncalibrated, 1000 Hz | 0.002037 | log units |  |  |
| bw.1000.deviation-calibrated | \|recovered difference - 0.338\|, calibrated, 1000 Hz | 0.005286 | log units |  |  |
| bw.2000.transfer-error | Transfer error against the lag reference, follower bandwidth 2000 Hz | 0.00343 |  |  |  |
| bw.5000.transfer-error | Transfer error against the lag reference, follower bandwidth 5000 Hz | 0.002572 |  |  |  |
| bw.5000.deviation-raw | \|recovered difference - 0.338\|, uncalibrated, 5000 Hz | 0.003493 | log units |  |  |
| bw.5000.deviation-calibrated | \|recovered difference - 0.338\|, calibrated, 5000 Hz | 0.005243 | log units |  |  |
| bw.inf.transfer-error | Transfer error against the lag reference, follower bandwidth ideal | 0.001996 |  |  |  |
| bw.inf.deviation-raw | \|recovered difference - 0.338\|, uncalibrated, inf Hz | 0.004966 | log units |  |  |
| bw.inf.deviation-calibrated | \|recovered difference - 0.338\|, calibrated, inf Hz | 0.005234 | log units |  |  |
| bw.required-for-1pct | Follower bandwidth above which the transfer error stays at or below 1% (log-interpolated) | 261.9 | Hz (machine) |  |  |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- The transfer error does not fall monotonically with the follower bandwidth over this sweep.
- Ideal followers (not plotted): transfer error 0.00200.
- Calibration: once per machine against the digital reference at the default table; targets at truthVector(seed + 100) (addendum F1).
- Plant evaluations (CSD runs): 1099; plus 3 reference evaluations.

Series:

- `bw.transfer-error` (7 points)

## Tolerance Monte Carlo

Scenario `tolerance-monte-carlo`: **report only** in 4.1 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| tol.0.5.transfer-error-mean | Transfer error against the reference, 0.5% scatter (mean) | 0.009218 |  |  |  |
| tol.0.5.raw.mean-deviation | Mean of (recovered difference - 0.338), 0.5%, uncalibrated | -0.01406 | log units |  |  |
| tol.0.5.raw.sd-difference | Sd of the recovered difference, 0.5%, uncalibrated | 0.03334 | log units |  |  |
| tol.0.5.raw.max-deviation | Largest \|recovered difference - 0.338\|, 0.5%, uncalibrated | 0.06164 | log units |  |  |
| tol.0.5.raw.in-band-fraction | Share of seeds within 0.338 +- 0.12, 0.5%, uncalibrated | 1 |  |  |  |
| tol.0.5.raw.rms-gain-error | RMS error of the base fit's gains against truth, 0.5%, uncalibrated | 0.05383 | log units |  |  |
| tol.0.5.cal.mean-deviation | Mean of (recovered difference - 0.338), 0.5%, calibrated | -0.006179 | log units |  |  |
| tol.0.5.cal.sd-difference | Sd of the recovered difference, 0.5%, calibrated | 0.0078 | log units |  |  |
| tol.0.5.cal.max-deviation | Largest \|recovered difference - 0.338\|, 0.5%, calibrated | 0.02049 | log units |  |  |
| tol.0.5.cal.in-band-fraction | Share of seeds within 0.338 +- 0.12, 0.5%, calibrated | 1 |  |  |  |
| tol.0.5.cal.rms-gain-error | RMS error of the base fit's gains against truth, 0.5%, calibrated | 0.00748 | log units |  |  |
| tol.1.transfer-error-mean | Transfer error against the reference, 1% scatter (mean) | 0.01787 |  |  |  |
| tol.1.raw.mean-deviation | Mean of (recovered difference - 0.338), 1%, uncalibrated | -0.01536 | log units |  |  |
| tol.1.raw.sd-difference | Sd of the recovered difference, 1%, uncalibrated | 0.06344 | log units |  |  |
| tol.1.raw.max-deviation | Largest \|recovered difference - 0.338\|, 1%, uncalibrated | 0.1009 | log units |  |  |
| tol.1.raw.in-band-fraction | Share of seeds within 0.338 +- 0.12, 1%, uncalibrated | 1 |  |  |  |
| tol.1.raw.rms-gain-error | RMS error of the base fit's gains against truth, 1%, uncalibrated | 0.1057 | log units |  |  |
| tol.1.cal.mean-deviation | Mean of (recovered difference - 0.338), 1%, calibrated | -0.004466 | log units |  |  |
| tol.1.cal.sd-difference | Sd of the recovered difference, 1%, calibrated | 0.009732 | log units |  |  |
| tol.1.cal.max-deviation | Largest \|recovered difference - 0.338\|, 1%, calibrated | 0.02244 | log units |  |  |
| tol.1.cal.in-band-fraction | Share of seeds within 0.338 +- 0.12, 1%, calibrated | 1 |  |  |  |
| tol.1.cal.rms-gain-error | RMS error of the base fit's gains against truth, 1%, calibrated | 0.01393 | log units |  |  |
| tol.2.transfer-error-mean | Transfer error against the reference, 2% scatter (mean) | 0.03549 |  |  |  |
| tol.2.raw.mean-deviation | Mean of (recovered difference - 0.338), 2%, uncalibrated | 0.01342 | log units |  |  |
| tol.2.raw.sd-difference | Sd of the recovered difference, 2%, uncalibrated | 0.1423 | log units |  |  |
| tol.2.raw.max-deviation | Largest \|recovered difference - 0.338\|, 2%, uncalibrated | 0.1893 | log units |  |  |
| tol.2.raw.in-band-fraction | Share of seeds within 0.338 +- 0.12, 2%, uncalibrated | 0.5 |  |  |  |
| tol.2.raw.rms-gain-error | RMS error of the base fit's gains against truth, 2%, uncalibrated | 0.2143 | log units |  |  |
| tol.2.cal.mean-deviation | Mean of (recovered difference - 0.338), 2%, calibrated | -0.001053 | log units |  |  |
| tol.2.cal.sd-difference | Sd of the recovered difference, 2%, calibrated | 0.01395 | log units |  |  |
| tol.2.cal.max-deviation | Largest \|recovered difference - 0.338\|, 2%, calibrated | 0.02641 | log units |  |  |
| tol.2.cal.in-band-fraction | Share of seeds within 0.338 +- 0.12, 2%, calibrated | 1 |  |  |  |
| tol.2.cal.rms-gain-error | RMS error of the base fit's gains against truth, 2%, calibrated | 0.02834 | log units |  |  |
| tol.5.transfer-error-mean | Transfer error against the reference, 5% scatter (mean) | 0.08818 |  |  |  |
| tol.5.raw.mean-deviation | Mean of (recovered difference - 0.338), 5%, uncalibrated | -0.1284 | log units |  |  |
| tol.5.raw.sd-difference | Sd of the recovered difference, 5%, uncalibrated | 0.2854 | log units |  |  |
| tol.5.raw.max-deviation | Largest \|recovered difference - 0.338\|, 5%, uncalibrated | 0.4284 | log units |  |  |
| tol.5.raw.in-band-fraction | Share of seeds within 0.338 +- 0.12, 5%, uncalibrated | 0 |  |  |  |
| tol.5.raw.rms-gain-error | RMS error of the base fit's gains against truth, 5%, uncalibrated | 0.589 | log units |  |  |
| tol.5.cal.mean-deviation | Mean of (recovered difference - 0.338), 5%, calibrated | 0.008984 | log units |  |  |
| tol.5.cal.sd-difference | Sd of the recovered difference, 5%, calibrated | 0.02794 | log units |  |  |
| tol.5.cal.max-deviation | Largest \|recovered difference - 0.338\|, 5%, calibrated | 0.03904 | log units |  |  |
| tol.5.cal.in-band-fraction | Share of seeds within 0.338 +- 0.12, 5%, calibrated | 1 |  |  |  |
| tol.5.cal.rms-gain-error | RMS error of the base fit's gains against truth, 5%, calibrated | 0.07909 | log units |  |  |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- Scatter level l: rod diameter l/4 % (one draw per unit and per link stick), damper l %, exact masses. Targets at truthVector(seed + i); calibration at the prior means.
- Plant evaluations (CSD runs): 7876; plus 49 reference evaluations.

Series:

- `tol.sd.raw` (4 points)
- `tol.sd.calibrated` (4 points)

## Record length sweep: what a fit would need with a random drive

Scenario `record-length-sweep`: **report only** in 10.6 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| rl.surrogate.64.csd-error | Surrogate rig with 64 averages against the analytic CSD (mean of 4) | 0.2194 |  |  |  |
| rl.surrogate.64.deviation-mean-abs | Mean \|recovered difference - 0.338\|, surrogate rig with 64 averages in the loop | 0.305 | log units |  |  |
| rl.surrogate.64.record-seconds | Record per evaluation for 64 averages (2 s segments, 50% overlap) | 67.58 | s (model) |  |  |
| rl.surrogate.256.csd-error | Surrogate rig with 256 averages against the analytic CSD (mean of 4) | 0.1115 |  |  |  |
| rl.surrogate.256.deviation-mean-abs | Mean \|recovered difference - 0.338\|, surrogate rig with 256 averages in the loop | 0.1267 | log units |  |  |
| rl.surrogate.256.record-seconds | Record per evaluation for 256 averages (2 s segments, 50% overlap) | 270.3 | s (model) |  |  |
| rl.surrogate.1024.csd-error | Surrogate rig with 1024 averages against the analytic CSD (mean of 4) | 0.05602 |  |  |  |
| rl.surrogate.1024.deviation-mean-abs | Mean \|recovered difference - 0.338\|, surrogate rig with 1024 averages in the loop | 0.1041 | log units |  |  |
| rl.surrogate.1024.record-seconds | Record per evaluation for 1024 averages (2 s segments, 50% overlap) | 1081 | s (model) |  |  |
| rl.surrogate.4096.csd-error | Surrogate rig with 4096 averages against the analytic CSD (mean of 4) | 0.02808 |  |  |  |
| rl.surrogate.4096.deviation-mean-abs | Mean \|recovered difference - 0.338\|, surrogate rig with 4096 averages in the loop | 0.07307 | log units |  |  |
| rl.surrogate.4096.record-seconds | Record per evaluation for 4096 averages (2 s segments, 50% overlap) | 4325 | s (model) |  |  |
| rl.surrogate.16384.csd-error | Surrogate rig with 16384 averages against the analytic CSD (mean of 4) | 0.0143 |  |  |  |
| rl.surrogate.16384.deviation-mean-abs | Mean \|recovered difference - 0.338\|, surrogate rig with 16384 averages in the loop | 0.05397 | log units |  |  |
| rl.surrogate.16384.record-seconds | Record per evaluation for 16384 averages (2 s segments, 50% overlap) | 17300 | s (model) |  |  |
| rl.welch.16.error | Welch against the analytic CSD, 16 s record | 0.4839 |  |  |  |
| rl.mar-pipeline.16.error | MAR(8), pipeline windows, against the analytic CSD, 16 s record | 0.4425 |  |  |  |
| rl.mar-pooled.16.error | MAR(8), one model on the whole record, against the analytic CSD, 16 s record | 0.3245 |  |  |  |
| rl.welch.64.error | Welch against the analytic CSD, 64 s record | 0.2074 |  |  |  |
| rl.mar-pipeline.64.error | MAR(8), pipeline windows, against the analytic CSD, 64 s record | 0.304 |  |  |  |
| rl.mar-pooled.64.error | MAR(8), one model on the whole record, against the analytic CSD, 64 s record | 0.2244 |  |  |  |
| rl.welch.256.error | Welch against the analytic CSD, 256 s record | 0.1065 |  |  |  |
| rl.mar-pipeline.256.error | MAR(8), pipeline windows, against the analytic CSD, 256 s record | 0.2757 |  |  |  |
| rl.mar-pooled.256.error | MAR(8), one model on the whole record, against the analytic CSD, 256 s record | 0.1992 |  |  |  |
| rl.mar.projection-bias | MAR(8) with infinite data (projection of the measured spectrum) against the analytic CSD | 0.1947 |  |  |  |
| rl.mar-pooled.256.error-vs-projection | Pooled MAR(8) on 256 s against the infinite-data projection | 0.03802 |  |  |  |
| rl.multisine.record-seconds | Multisine rig: simulated model time per evaluation | 12 | s (model) |  |  |
| rl.multisine.csd-error | Multisine rig (12 s, default sensor noise) against the analytic CSD | 0.0002151 |  |  |  |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- Conclusion (plan D3): a CSD estimated from a random drive has a relative error of about 2 / sqrt(K) for K averages, while a fit needs about 0.05% (the planted +0.338 moves the CSD by 0.13%); that is more than 10^7 averages per evaluation. Fits with a measured rig therefore use the multisine drive. The pipeline's MAR(8) is biased (model order and short windows); it is reported, never used inside a fit against an analytic target.
- Surrogate targets: lag reference at truthVector(seed + 100) and the same plus 0.338 (addendum F1).
- Surrogate plant evaluations: 5112; rig runs: 10; simulated 1038 s of model time.

Series:

- `rl.surrogate.csd-error` (5 points)
- `rl.surrogate.deviation` (5 points)
- `rl.welch` (3 points)
- `rl.mar-pipeline` (3 points)
- `rl.mar-pooled` (3 points)

## Error of the one-resonator-per-region machine

Scenario `reduced-variant`: **report only** in 0.3 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| reduced.transfer-error | Reduced variant against the lag reference, transfer, all entries | 0.1162 |  |  |  |
| reduced.transfer-error-own-region | Reduced variant, transfer entries with output region = drive region | 0.1104 |  |  |  |
| reduced.transfer-error-between-regions | Reduced variant, transfer entries between regions | 0.9712 |  |  |  |
| reduced.csd-error | Reduced variant against the lag reference, CSD, prior means | 0.2056 |  |  |  |
| reduced.deviation-raw | \|recovered difference - 0.338\|, reduced variant, uncalibrated | 0.338 | log units |  |  |
| reduced.deviation-calibrated | \|recovered difference - 0.338\|, reduced variant, calibrated at the default table | 0.338 | log units |  |  |
| reduced.residual | Relative residual of the uncalibrated base fit, reduced variant | 0.2136 |  |  |  |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- Machine check reduced-fit-error: 0.11616610771250696. Reduced variant (one resonator per region; f0 = 34.5, 34.5, 34.5, 34.5 Hz model, damping 0.47, 0.47, 0.47, 0.47): reported, not judged. Relative transfer error against the full network at prior knobs over 4 to 45 Hz: 0.116 overall, 0.110 on the diagonal, 0.971 off the diagonal. It does not reproduce between-region coupling (off-diagonal error 0.971). Each pair's follower gain moves with the mean of the log-gains of the pair's full links (a choice, not a derivation).
- Machine check reduced-fit-error-offdiag: 0.9712220150659491. Reduced variant, between-region paths only: relative error 0.971 (reported, not judged). It does not reproduce between-region coupling (off-diagonal error 0.971).
- Criterion M5: the reduced variant's error is reported, never judged.
- Plant evaluations (CSD runs): 324.

Series:

- `reduced.error-by-frequency` (42 points)

## What the reference-point calibration does

Scenario `calibration`: **report only** in 0.2 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| cal.raw.csd-error | Scattered machine against the reference, CSD, at the calibration table | 0.01112 |  |  |  |
| cal.calibrated.csd-error | Calibrated machine against the reference, CSD, at the calibration table | 8.641e-22 |  |  |  |
| cal.correction-norm | Calibration correction \|Delta\| / \|reference\| | 0.01112 |  |  |  |
| cal.raw.csd-error.0.1 | Scattered machine against the reference, CSD, knob distance (sd) 0.1 (mean of 4) | 0.01114 |  |  |  |
| cal.calibrated.csd-error.0.1 | Calibrated machine against the reference, CSD, knob distance (sd) 0.1 (mean of 4) | 0.0002565 |  |  |  |
| cal.raw.csd-error.0.25 | Scattered machine against the reference, CSD, knob distance (sd) 0.25 (mean of 4) | 0.01118 |  |  |  |
| cal.calibrated.csd-error.0.25 | Calibrated machine against the reference, CSD, knob distance (sd) 0.25 (mean of 4) | 0.0006992 |  |  |  |
| cal.raw.csd-error.0.5 | Scattered machine against the reference, CSD, knob distance (sd) 0.5 (mean of 4) | 0.01134 |  |  |  |
| cal.calibrated.csd-error.0.5 | Calibrated machine against the reference, CSD, knob distance (sd) 0.5 (mean of 4) | 0.001668 |  |  |  |
| cal.raw.csd-error.1 | Scattered machine against the reference, CSD, knob distance (sd) 1 (mean of 4) | 0.01263 |  |  |  |
| cal.calibrated.csd-error.1 | Calibrated machine against the reference, CSD, knob distance (sd) 1 (mean of 4) | 0.00533 |  |  |  |
| cal.bench.available | Bench trim of every unit available from the machine (1) or not (0) | 0 |  |  |  |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- The machine offers no bench trim (MachineApi.calibrate was refused, addendum B); only the reference-point calibration is shown.
- Calibration: one machine measurement and one digital reference evaluation at the default table; Delta = S_ref - S_machine is added to every later measurement.
- Plant evaluations (CSD runs, machine and reference): 70.

Series:

- `cal.raw` (4 points)
- `cal.calibrated` (4 points)

## A fit with the measured rig in the loop

Scenario `rig-in-the-loop`: **PASS** in 15.1 s.

| Metric | Label | Value | Unit | Threshold | Pass |
|---|---|---|---|---|---|
| ril.deviation | \|recovered difference - 0.338\|, rig in the loop, calibrated | 0.005309 | log units | <= 0.05 | yes |
| ril.parity | Largest knob difference of the planted fit, rig against analytic plant (same protocol) | 0.006317 | log units | <= 0.02 | yes |
| ril.recovered-difference | Recovered difference, rig in the loop | 0.3327 | log units |  |  |
| ril.analytic.recovered-difference | Recovered difference, analytic plant in the loop (same protocol) | 0.3316 | log units |  |  |
| ril.evaluations | Rig runs (measurements), calibration included | 38 | count |  |  |
| ril.machine-seconds | Simulated model time of the rig runs | 912 | s (model) |  |  |
| ril.repeatability | Relative difference of two rig CSDs at the same knobs, divided by sqrt(2) | 0.0001051 |  |  |  |
| ril.sensor-noise | Sensor noise of the rig, RMS | 0.00004 | model volts |  |  |
| ril.sensor-noise-m | Sensor noise of the rig, RMS, in metres | 4e-11 | m |  |  |
| ril.sensor-noise-limit | Sensor noise at which the posterior sd of A2[3<-4] reaches 0.05 | 0.001545 | model volts |  |  |
| ril.sensor-noise-limit-m | Sensor noise at which the posterior sd of A2[3<-4] reaches 0.05, in metres | 1.545e-9 | m |  |  |

Notes:

- Judged against the machine's own lag delay model. Results are not comparable with the paper's archived SPM gains without refitting the recordings under the lag model.
- The rig is driven with a known periodic test drive (multisine), one region at a time; the cross-spectrum is built from the measured transfer. Jacobian measured once with step 0.2 and shared by the two fits; calibration once at the default table, which differs from the targets' truth (addendum F1).
- Sensor noise 0.00004 model volts RMS = 40.0 pm at 0.000001 m per model volt. Reaching this needs high-end capacitive or interferometric displacement sensing.
- Rig runs: 38 (plus 2 for the repeatability probes); simulated 912 s of model time; analytic plant evaluations: 62.

Series:

- `ril.gains.recovered.rig` (12 points)
- `ril.gains.recovered.analytic` (12 points)

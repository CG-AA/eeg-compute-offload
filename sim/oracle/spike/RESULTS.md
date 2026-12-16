# Physics spike results (Step 0a)

Run on 2026-12-16 with `python3 spike.py`, `python3 probe.py`, `python3 probe2.py` (numpy only).
Reference equations ported from the SPM source at `github.com/spm/spm` (main):
`spm_fx_cmc.m`, `spm_dcm_delay.m`, `spm_dcm_mtf.m`, `spm_csd_mtf.m`, `spm_csd_mtf_gu.m`, `spm_cmc_priors.m`, `spm_L_priors.m`.
Setup: 4 regions, H1 mask, 32 states, SPM prior values, 42 bins from 4 to 45 Hz, source-space output (sp voltage per region).
Error metric: relative Frobenius error of the complex transfer (or CSD) over the band.

## What holds

| Finding | Number |
|---|---|
| Reference is stable at SPM defaults | largest real part of an eigenvalue -30.6 1/s; least-damped mode 7.4 Hz, damping ratio 0.55 |
| SPM's eigenvalue conditioning is irrelevant here | changes the transfer by 1e-16 |
| Machine built element by element equals the reference **when delays are off** | 4.6e-10 |
| Physical values at 20 g per population | total stiffness 49 to 6333 N/m, dampers 1.4 to 13.7 N s/m, 36 powered links (24 intrinsic, 12 extrinsic), link sticks 12 to 2667 N/m = 0.80 to 3.08 mm steel rod at 100 mm |
| Suspension stiffness | negative for 6 of 16 units at follower gain 1; all positive from follower gain 2 (thinner sticks) |
| Passive sticks instead of powered links | transfer error 4% at isolation 0.99, 30% at 0.9, 102% at 0 |
| Gains are recoverable inside one model family | noise-free, signal-dominated: max error 2e-4 in log-gain; the +0.338 on A{2} 4→3 comes back as 0.338 |
| Part tolerance, same family, uncalibrated machine | stiffness and damper error 1% (rod diameter 0.25%): rms gain error 0.09, planted +0.338 recovered as 0.31 ± 0.05. At 2%: 0.34 ± 0.07. At 5%: 0.27 ± 0.11, rms gain error 0.58 |

## What does not hold

**SPM's delay operator cannot be reproduced by a sparse machine.**

- SPM does not apply a delay per link. `spm_dcm_delay` builds a matrix operator Q (a 256-term series) and uses Q·J as the Jacobian and Q·B as the input matrix.
- Q·J is dense: 217 position couplings and 216 velocity couplings out of 256 possible, where the link pattern has 52. The largest entry outside the pattern is 40% of the largest entry. The drive is spread over 55 entries instead of 4.
- Keeping only the 36 physical links (with position and velocity gain) leaves 21 to 46% transfer error.

How far apart the delay treatments are (same table):

| Compared | Transfer error |
|---|---|
| No delay vs SPM operator | 29% |
| First-order SPM variant vs SPM operator | 19% |
| True pure delays per link vs SPM operator | 17% |
| First-order vs true pure delays | 3.6% |
| Machine with lagging followers (1 ms, 8 ms) vs true pure delays | 6.4% |
| Machine with lagging followers vs SPM operator | 18% |

The gap sits in the between-region paths (4←1: 22%, 3←4: 17%); within-region paths differ by 2%.

**Gains do not transfer between delay treatments.** Data generated with the SPM operator, fitted with another treatment: residual stays near 15%, absolute gains are off by 2 to 3 log units rms, and a planted +0.338 on A{2} 4→3 is recovered as -0.13 ± 0.04 (first-order SPM variant) or +0.07 ± 0.05 (machine). So fitted gains are a property of the delay treatment as much as of the data.

## Other things the planners must know

- At SPM default values with unit lead field, 94% of the CSD is channel noise. Sensitivity to the 12 gains is then very low (relative singular values 0.004 to 0.0003). Tests must set a lead-field scale where signal dominates, as real fits do by scaling the data.
- SPM delays a population's own restoring term by 1 ms. A spring cannot do that; to first order it equals a lighter damper (`c = 2m/τ - m·d/τ²`).
- Follower lag as delay needs low bandwidth: 160 Hz for 1 ms, 20 Hz for 8 ms.
- Critical damping at 80 Hz on 20 g needs 13.7 N s/m, high for an eddy-current damper. Lower mass or a slower time scale reduces it in proportion.
- Model mismatch of about 5% in transfer already moves fitted gains by about 0.5 log units. Fit parity needs the machine and its digital twin to agree far better than the 5% first proposed: target 0.5% or better, or a calibration step.

# End result

- Layer: L0 Goal
- Side: virtual (software and math)
- Status: open

## Question

Which output of the EEG pipeline the physical system has to deliver.

Options: cross-spectra per recording (stage 01); coupling gains per recording (stage 02); group contrast (stage 03); diagnosis score (stage 04).

## From the EEG pipeline

- Stage 01 gives a complex cross-spectral density per recording: 42 frequencies × 8 modes × 8 modes.
- Stage 02 gives a posterior mean, covariance and free energy per recording. Twelve coupling log-gains are carried forward.
- Stage 03 gives the adjusted depression-minus-control contrast on those 12 gains. One link, the A{2} connection 4 → 3, differs by +0.338 (approximate 95% interval 0.191 to 0.484).
- Stage 04 gives a held-out diagnosis score: AUC 0.584 from the DCM means, against 0.638 from demographics and recording composition alone.

Source: [Paper 2 methods summary](../sources/Paper2_EEG_DCM_PEB_Methods.md).

## Reading

Diagnosis prediction is a weak target, because the DCM features did not beat the baseline. Reproducing the per-recording DCM fit is the better-defined result.

This section is an interpretation of the source, not part of it.

## Constrained by

Nothing. This is a starting point.

## Constrains

- [Required dynamics](../L1-requirements/required-dynamics.md): the pipeline output that has to be reproduced (compute capacity)

## Candidates

- Pressure-box proposal: Not specified. The proposal mentions only a linear classifier.

## Decision

Open.

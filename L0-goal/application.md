# Application

- Layer: L0 Goal
- Side: fixed input to the project
- Status: fixed

## Question

Fixed. The system processes EEG.

## From the EEG pipeline

- Resting-state EEG from the TDBRAIN dataset: 610 recordings (318 eyes closed, 292 eyes open) from 323 people (158 healthy controls, 165 with major depressive disorder).
- 26 channels, average-referenced, filtered to 1–48 Hz, resampled to 125 Hz and cut into 4 s epochs of 500 samples.
- Analysed in SPM25 with spectral dynamic causal modelling (DCM) and parametric empirical Bayes (PEB).

Source: [Paper 2 methods summary](../sources/Paper2_EEG_DCM_PEB_Methods.md).

## Reading

All input is recorded, so it can be replayed at any speed, and interference with a live EEG pickup does not arise yet.

This section is an interpretation of the source, not part of it.

## Constrained by

Nothing. This is a starting point.

## Constrains

- [Signal range](../L1-requirements/signal-range.md): EEG band, amplitude (bandwidth)
- [Coupling medium](../L2-method/coupling-medium.md): must not disturb the EEG pickup once the input is live (side effects)

## Candidates

- Pressure-box proposal: Recorded, de-identified EEG first; live later.

## Decision

EEG.

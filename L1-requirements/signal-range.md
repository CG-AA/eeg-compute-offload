# Signal range

- Layer: L1 Requirements
- Side: virtual (software and math)
- Status: open

## Question

Which part of the EEG is kept and how it is scaled in time.

Options: frequency band, amplitude range, real-time or time-stretched playback.

## From the EEG pipeline

- Filtered to 1–48 Hz. The model is fitted on 42 integer frequencies from 4 to 45 Hz.
- Sampled at 125 Hz in 4 s epochs. The eyes-closed example keeps 26 epochs.
- An epoch is rejected above 1000 µV peak-to-peak or above a 50 µV jump between adjacent samples.
- The 26 channels are reduced to 8 sensor modes before any spectral step.

Source: [Paper 2 methods summary](../sources/Paper2_EEG_DCM_PEB_Methods.md).

## Reading

The band to carry is 4–45 Hz at 1 Hz resolution, on 8 signals rather than 26. Epochs up to 1000 µV peak-to-peak pass screening, so a ±50 µV full scale would clip some retained data.

This section is an interpretation of the source, not part of it.

## Constrained by

- [Application](../L0-goal/application.md): EEG band, amplitude (bandwidth)

## Constrains

- [Coupling medium](../L2-method/coupling-medium.md): band to carry (bandwidth)

## Candidates

- Pressure-box proposal: 0.5–50 Hz, ±50 µV, played at 1×.

## Decision

Open.

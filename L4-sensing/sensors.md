# Sensors

- Layer: L4 Sensing
- Side: physical
- Status: open

## Question

Sensor type, noise floor and sampling.

Options: by quantity: pressure, position, force, field.

## From the EEG pipeline

- The cross-spectra are complex, so the phase between outputs is part of the data.
- The fitted band is 4–45 Hz in 1 Hz steps.

Source: [Paper 2 methods summary](../sources/Paper2_EEG_DCM_PEB_Methods.md).

## Reading

Sensors need matched phase across eight channels, and a record long enough for 1 Hz resolution at the chosen playback speed.

This section is an interpretation of the source, not part of it.

## Constrained by

- [Scale and housing](../L3-build/scale-and-housing.md): signal size against the sensor noise floor (signal level)
- [Readout points](readout-points.md): quantity and range to measure (signal level)

## Constrains

- [Validation](../L5-readout-and-proof/validation.md): the usable band actually measured (bandwidth)

## Candidates

- Pressure-box proposal: Differential pressure sensor, ≤2 Pa RMS, ≥1 kS/s.

## Decision

Open.

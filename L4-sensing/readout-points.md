# Readout points

- Layer: L4 Sensing
- Side: physical
- Status: open

## Question

Which physical states are read out, and where.

Options: medium state, element positions, forces, link settings.

## From the EEG pipeline

- The fit compares eight sensor-mode outputs with the observed cross-spectra, as complex values at each of 42 frequencies.
- The outputs are a fixed linear mix of the 32 states.

Source: [Paper 2 methods summary](../sources/Paper2_EEG_DCM_PEB_Methods.md).

## Reading

All eight outputs have to be read at once with their relative phase kept. If the result is the set of fitted gains, the settings of the six links are read out too.

This section is an interpretation of the source, not part of it.

## Constrained by

- [Element behaviour](../L3-build/element-behaviour.md): states worth reading (compute capacity)

## Constrains

- [Sensors](sensors.md): quantity and range to measure (signal level)
- [Digital readout](../L5-readout-and-proof/digital-readout.md): features available (compute capacity)

## Candidates

- Pressure-box proposal: Chamber pressure, node positions, receiver force.

## Decision

Open.

# Coupling medium

- Layer: L2 Method
- Side: physical
- Status: open

## Question

The physical quantity that couples the elements.

Options: air pressure, EM field, mechanical linkage, acoustic cavity, liquid.

## From the EEG pipeline

- Nothing in the pipeline names a medium. It asks for 4–45 Hz and for links between four regions that can be set one by one.

Source: [Paper 2 methods summary](../sources/Paper2_EEG_DCM_PEB_Methods.md).

## Reading

A medium that every element shares as one quantity couples every pair equally. This model needs each of six links set on its own.

This section is an interpretation of the source, not part of it.

## Constrained by

- [Signal range](../L1-requirements/signal-range.md): band to carry (bandwidth)
- [Required dynamics](../L1-requirements/required-dynamics.md): states, directed links and delays needed (compute capacity)
- [Application](../L0-goal/application.md): must not disturb the EEG pickup once the input is live (side effects)

## Constrains

- [Input drive](../L3-build/input-drive.md): what to drive, how fast (bandwidth)
- [Coupling structure](coupling-structure.md): the coupling structure the medium allows (compute capacity)
- [Scale and housing](../L3-build/scale-and-housing.md): containment, shielding (side effects)

## Candidates

- Pressure-box proposal: Sealed air pressure.

## Decision

Open.

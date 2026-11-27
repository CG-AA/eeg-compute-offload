# Coupling medium

- Layer: L2 Method
- Side: physical
- Status: open

## Question

The physical quantity that couples the elements.

Options: air pressure, EM field, mechanical linkage, acoustic cavity, liquid.

## Constrained by

- [Signal range](../L1-requirements/signal-range.md): band to carry (bandwidth)
- [Required dynamics](../L1-requirements/required-dynamics.md): states, memory and nonlinearity needed (compute capacity)
- [Application](../L0-goal/application.md): must not disturb the EEG pickup once the input is live (side effects)

## Constrains

- [Input drive](../L3-build/input-drive.md): what to drive, how fast (bandwidth)
- [Coupling structure](coupling-structure.md): the coupling structure the medium allows (compute capacity)
- [Scale and housing](../L3-build/scale-and-housing.md): containment, shielding (side effects)

## Candidates

- Pressure-box proposal: Sealed air pressure.

## Decision

Open.

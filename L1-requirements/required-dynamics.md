# Required dynamics

- Layer: L1 Requirements
- Side: virtual (software and math)
- Status: open

## Question

What the physics must do, stated without naming a medium.

Options: number of states, which links exist and in which direction, delays, what must be adjustable.

## From the EEG pipeline

- Four regions, each a canonical microcircuit with four populations and eight states: 32 states in all.
- The model is linearised at its steady state before the spectra are computed.
- Directed links follow a fixed mask (H1): forward 1 → 4, 2 → 4 and 4 → 3, backward in the reverse directions. Six links with two gain classes each give 12 log-gains.
- A delay operator acts on the linearised dynamics. Eight sensor modes are read out. The example posterior covers 179 parameters.

Source: [Paper 2 methods summary](../sources/Paper2_EEG_DCM_PEB_Methods.md).

## Reading

If the forward model is the stage replaced, the requirement is a linear 32-state network with six separately adjustable directed links and eight outputs. Nonlinearity is not required. Direction and adjustability are.

This section is an interpretation of the source, not part of it.

## Constrained by

- [End result](../L0-goal/end-result.md): the pipeline output that has to be reproduced (compute capacity)
- [Compute to replace](../L0-goal/compute-to-replace.md): the work the physics has to take over (compute capacity)

## Constrains

- [Coupling medium](../L2-method/coupling-medium.md): states, directed links and delays needed (compute capacity)

## Candidates

- Pressure-box proposal: Not specified.

## Decision

Open.

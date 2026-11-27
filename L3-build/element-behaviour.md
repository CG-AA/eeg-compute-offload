# Element behaviour

- Layer: L3 Build
- Side: physical and virtual
- Status: open

## Question

How each element responds to the medium.

Options: rigidly driven, passive resonator, actively controlled.

## From the EEG pipeline

- Each region holds spiny stellate, superficial pyramidal, deep pyramidal and inhibitory interneuron populations, eight states together.
- The regional dynamics are used in linearised form.

Source: [Paper 2 methods summary](../sources/Paper2_EEG_DCM_PEB_Methods.md).

## Reading

An element has to behave as a small linear resonant circuit with settable gains. Where a gain is set by a controller, that controller is compute that stays digital.

This section is an interpretation of the source, not part of it.

## Constrained by

- [Coupling structure](../L2-method/coupling-structure.md): the dynamics, direction and adjustability the medium and structure lack (compute capacity)

## Constrains

- [Readout points](../L4-sensing/readout-points.md): states worth reading (compute capacity)

## Candidates

- Pressure-box proposal: Position-held input node; sprung or impedance-controlled responder.

## Decision

Open.

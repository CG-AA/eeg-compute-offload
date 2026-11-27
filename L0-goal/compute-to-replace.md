# Compute to replace

- Layer: L0 Goal
- Side: physical and virtual
- Status: open

## Question

Which stage of the EEG pipeline the physics takes over.

Options: mode projection (inside stage 01); spectral estimation (stage 01); DCM forward model (inside stage 02); DCM inversion (stage 02).

## From the EEG pipeline

- Stage 01 projects 26 channels onto 8 modes, fits an order-8 autoregressive model per window and forms the cross-spectral density at 42 integer frequencies.
- Stage 02 linearises a 32-state model, predicts the cross-spectra through T(f) = C(i2πf·I − J)⁻¹B, and adjusts parameters by variational Laplace until the prediction matches the observation. One fit per recording.
- Stages 03 and 04 run PEB, model reduction and nested cross-validation on 12 parameters per participant.

Source: [Paper 2 methods summary](../sources/Paper2_EEG_DCM_PEB_Methods.md).

## Reading

Stage 02 is the iterative one, and its forward model is the frequency response of a linear dynamical system, which is what a driven physical network produces. Stages 03 and 04 work on 12 numbers per person and are not worth moving.

This section is an interpretation of the source, not part of it.

## Constrained by

- [Coupling structure](../L2-method/coupling-structure.md): the capacity the physics reaches caps what compute can be replaced (compute capacity, feedback)

## Constrains

- [Required dynamics](../L1-requirements/required-dynamics.md): the work the physics has to take over (compute capacity)
- [Validation](../L5-readout-and-proof/validation.md): the archived digital result to match (proof)

## Candidates

- Pressure-box proposal: Not specified. Compared against a digital weighted sum.

## Decision

Open.

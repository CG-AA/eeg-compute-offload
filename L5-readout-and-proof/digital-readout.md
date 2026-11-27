# Digital readout

- Layer: L5 Readout and proof
- Side: virtual (software and math)
- Status: open

## Question

The digital work that remains after the physics.

Options: linear readout, the fitting loop, group statistics.

## From the EEG pipeline

- Stage 03 pools 12 gains per recording into participant posteriors, then fits a 323 × 7 group design with model reduction and averaging.
- Stage 04 is ridge logistic regression in nested cross-validation: five outer folds repeated ten times, five inner folds repeated three times.

Source: [Paper 2 methods summary](../sources/Paper2_EEG_DCM_PEB_Methods.md).

## Reading

Stages 03 and 04 stay digital. If the physics provides only the forward model, the loop that adjusts the gains stays digital too.

This section is an interpretation of the source, not part of it.

## Constrained by

- [Readout points](../L4-sensing/readout-points.md): features available (compute capacity)

## Constrains

- [Validation](validation.md): the result to compare against the baseline (proof)

## Candidates

- Pressure-box proposal: Linear classifier on pressure time features.

## Decision

Open.

# Validation

- Layer: L5 Readout and proof
- Side: physical and virtual
- Status: open

## Question

The evidence that the physics did the work.

Options: coupling-off control, archived digital result, pass criteria.

## From the EEG pipeline

- The SPM25 fits are archived: posterior mean, covariance and free energy per recording, with fitted cross-spectra and residuals.
- Group result to reproduce: the A{2} link 4 → 3 at +0.338 (0.191 to 0.484).
- The paper states that failed recovery limits mechanistic interpretation and that the prediction result is exploratory.

Source: [Paper 2 methods summary](../sources/Paper2_EEG_DCM_PEB_Methods.md).

## Reading

The baseline is concrete. The physical result should match the archived fitted cross-spectra and the 12 gains per recording.

This section is an interpretation of the source, not part of it.

## Constrained by

- [Sensors](../L4-sensing/sensors.md): the usable band actually measured (bandwidth)
- [Scale and housing](../L3-build/scale-and-housing.md): how the coupling is switched off (proof)
- [Compute to replace](../L0-goal/compute-to-replace.md): the archived digital result to match (proof)
- [Digital readout](digital-readout.md): the result to compare against the baseline (proof)

## Constrains

Nothing downstream.

## Candidates

- Pressure-box proposal: Vented-chamber run and a digital weighted-sum twin.

## Decision

Open.

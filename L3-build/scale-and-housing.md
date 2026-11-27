# Scale and housing

- Layer: L3 Build
- Side: physical
- Status: open

## Question

Physical size, element count and what contains the medium.

Options: volume, element size and count, containment, shielding.

## From the EEG pipeline

- Four regions, 16 populations, 32 states and 8 outputs.

Source: [Paper 2 methods summary](../sources/Paper2_EEG_DCM_PEB_Methods.md).

## Reading

The element count depends on how finely the model is copied: 4 elements if a region is one unit, 16 if each population is.

This section is an interpretation of the source, not part of it.

## Constrained by

- [Coupling medium](../L2-method/coupling-medium.md): containment, shielding (side effects)

## Constrains

- [Input drive](input-drive.md): load and travel the drive must deliver (signal level)
- [Sensors](../L4-sensing/sensors.md): signal size against the sensor noise floor (signal level)
- [Validation](../L5-readout-and-proof/validation.md): how the coupling is switched off (proof)

## Candidates

- Pressure-box proposal: 0.50 L rigid chamber, two 40 mm pistons.

## Decision

Open.

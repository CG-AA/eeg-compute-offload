# Input drive

- Layer: L3 Build
- Side: physical and virtual
- Status: open

## Question

What signal is pushed into the medium, and how.

Options: the EEG modes themselves or a broadband drive with a shaped spectrum; scaling; actuator type.

## From the EEG pipeline

- In stage 01 the input is the EEG itself, projected onto 8 modes.
- In stage 02 the model is driven by neural innovations with their own spectrum, and sensor noise is added at the output. The EEG enters only as the cross-spectra to be matched.

Source: [Paper 2 methods summary](../sources/Paper2_EEG_DCM_PEB_Methods.md).

## Reading

Which signal is driven depends on the stage replaced. For the forward model it is a noise drive into each region, not the EEG waveform.

This section is an interpretation of the source, not part of it.

## Constrained by

- [Coupling medium](../L2-method/coupling-medium.md): what to drive, how fast (bandwidth)
- [Scale and housing](scale-and-housing.md): load and travel the drive must deliver (signal level)

## Constrains

Nothing downstream.

## Candidates

- Pressure-box proposal: ±50 µV mapped to ±0.25 mm on a voice coil.

## Decision

Open.

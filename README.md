# EEG physical compute

Planning repo for moving heavy EEG computation out of software and into a physical system.
Only the application is fixed: EEG. Every other decision is open.

## Decision map

Open [decision-map.html](decision-map.html) in a browser. It shows the 14 decisions in six layers and the 20 constraints between them, coloured by the shared constraint each belongs to.

## Layers

Decide top to bottom. Each layer is chosen inside the limits set by the layers above it.

| Layer | Decisions |
|---|---|
| [L0 Goal](L0-goal/) | [Application](L0-goal/application.md), [End result](L0-goal/end-result.md), [Compute to replace](L0-goal/compute-to-replace.md) |
| [L1 Requirements](L1-requirements/) | [Signal range](L1-requirements/signal-range.md), [Required dynamics](L1-requirements/required-dynamics.md) |
| [L2 Method](L2-method/) | [Coupling medium](L2-method/coupling-medium.md), [Coupling structure](L2-method/coupling-structure.md) |
| [L3 Build](L3-build/) | [Scale and housing](L3-build/scale-and-housing.md), [Input drive](L3-build/input-drive.md), [Element behaviour](L3-build/element-behaviour.md) |
| [L4 Sensing](L4-sensing/) | [Sensors](L4-sensing/sensors.md), [Readout points](L4-sensing/readout-points.md) |
| [L5 Readout and proof](L5-readout-and-proof/) | [Validation](L5-readout-and-proof/validation.md), [Digital readout](L5-readout-and-proof/digital-readout.md) |

## The EEG pipeline to offload

From the [Paper 2 methods summary](sources/Paper2_EEG_DCM_PEB_Methods.md): resting-state EEG from TDBRAIN, analysed in SPM25.

| Stage | Does | Gives |
|---|---|---|
| 01 Spectral observation | Projects 26 channels onto 8 modes and estimates cross-spectra | Complex cross-spectral density, 42 frequencies × 8 × 8, for 4–45 Hz |
| 02 DCM fit | Fits a 32-state, four-region model to the cross-spectra, one iterative fit per recording | Posterior per recording; 12 coupling gains go forward |
| 03 Group PEB | Pools recordings within person and fits a between-person model | Adjusted group contrast on the 12 gains |
| 04 Prediction | Ridge logistic regression in nested cross-validation | Held-out diagnosis score |

## Working in this repo

- Each decision has one file in its layer directory: the question, the options, what the EEG pipeline says about it, a reading of that, what constrains it, what it constrains, the candidates so far, and the decision.
- "From the EEG pipeline" holds facts from the source. "Reading" holds interpretation and is open to challenge.
- When a decision is made, write it under "Decision" and change "Status".
- The graph itself (nodes and arrows) is defined in the script block at the bottom of `decision-map.html`. If you change it there, update the matching node files.

## Simulation prototype

A 3D simulation of one candidate (masses on bending sticks with powered one-way links) lives in [sim/](sim/). Start with the [grand plan](sim/docs/GRAND_PLAN.md) and the [physics spike results](sim/oracle/spike/RESULTS.md).

## Sources

Raw documents live in [sources/](sources/).

- [Paper2_EEG_DCM_PEB_Methods.md](sources/Paper2_EEG_DCM_PEB_Methods.md): the EEG pipeline, from recording to diagnosis prediction.
- [Pressure_Coupled_Actuator_Proposal.pdf](sources/Pressure_Coupled_Actuator_Proposal.pdf): one candidate design, using sealed air pressure as the medium.

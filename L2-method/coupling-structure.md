# Coupling structure

- Layer: L2 Method
- Side: physical
- Status: open

## Question

How the elements are connected through the medium.

Options: one shared state, nearest neighbours, pairwise links on a fixed mask, directed links.

## From the EEG pipeline

- The H1 model has four nodes: 1 occipital, 2 auditory / insula, 3 medial temporal, 4 precuneus / posterior cingulate.
- Forward links are 1 → 4, 2 → 4 and 4 → 3. Backward links run the other way. Node 4 is the hub.
- Forward and backward gains on the same pair are separate parameters, and the mask fixes which links exist at all.

Source: [Paper 2 methods summary](../sources/Paper2_EEG_DCM_PEB_Methods.md).

## Reading

The structure has to be sparse and directed. A passive link acts equally in both directions, so separate forward and backward gains need one-way or active elements.

This section is an interpretation of the source, not part of it.

## Constrained by

- [Coupling medium](coupling-medium.md): the coupling structure the medium allows (compute capacity)

## Constrains

- [Element behaviour](../L3-build/element-behaviour.md): the dynamics, direction and adjustability the medium and structure lack (compute capacity)
- [Compute to replace](../L0-goal/compute-to-replace.md): the capacity the physics reaches caps what compute can be replaced (compute capacity, feedback)

## Candidates

- Pressure-box proposal: One shared scalar: every node to every node.

## Decision

Open.

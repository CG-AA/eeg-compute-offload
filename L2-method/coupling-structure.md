# Coupling structure

- Layer: L2 Method
- Side: physical
- Status: open

## Question

How the elements are connected through the medium.

Options: one shared state, nearest neighbours, spatial modes.

## Constrained by

- [Coupling medium](coupling-medium.md): the coupling structure the medium allows (compute capacity)

## Constrains

- [Element behaviour](../L3-build/element-behaviour.md): the memory and nonlinearity the medium and structure lack (compute capacity)
- [Compute to replace](../L0-goal/compute-to-replace.md): the capacity the physics reaches caps what compute can be replaced (compute capacity, feedback)

## Candidates

- Pressure-box proposal: One shared scalar: every node to every node.

## Decision

Open.

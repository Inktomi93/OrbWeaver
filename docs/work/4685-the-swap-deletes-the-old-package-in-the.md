---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: A
scores: 2,2,3,2,2
area: inference
plan: model-facts
---

# The swap deletes the old package in the commit that adopts the new one

## What

The cutover: delete `packages/inference`, rename the new package to it (name and directory), move the parity harness's specifiers, and repoint the workspace rows — cake, subpaths, grouping, knip, tsconfig programs, test mirror — in one commit. Every application import says `@orb/inference` throughout: before the swap it resolves to the old package, after it to the renamed new one, so no application file changes and no specifier is rewritten.

## Why

A second package that outlives the swap is exactly the dingleberry the beside-build exists to avoid. Deleting it in the same commit is the only version where the tree cannot drift back into two implementations.

## Done when

One commit removes the old package and adopts the new one under its name; the gates name one package, not two; the application's import specifiers are byte-identical before and after; no parity specifier, alias or second door survives; the whole suite passes on the renamed package; and the harness is either deleted with the swap or kept only where its fixtures document a shape.

## Evidence

Filled at landing: what ran and where its output is.

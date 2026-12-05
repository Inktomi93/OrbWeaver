---
kind: work
status: open
updated: 2026-12-05
priority: P2
challenge: A
scores: 2,2,3,2,2
area: inference
plan: model-facts
---

# The swap deletes the old package in the commit that adopts the new one

## What

The cutover: delete `packages/inference`, rename the new package to it (name and directory), and repoint the workspace rows — cake, subpaths, grouping, knip, tsconfig programs, test mirror — in one commit, together with the changes that cannot land earlier because they cross the contract or the door: the OpenAI row's `responses` api and cell (4672), the selector replacing `selectRoute`'s `auto` (4641), the mark deletion and the readers that name a mark, `factsSchema`, the client's typed leaf keys (4677) and its rows reading a leaf's source (4674), and explain (4670). Every application import says `@orb/inference` throughout: before the swap it resolves to the old package, after it to the renamed new one, so **no import specifier is rewritten**. Files that name a mark do change, and that is the point of the commit rather than an exception to it.

## Why

A second package that outlives the swap is exactly the dingleberry the beside-build exists to avoid. Deleting it in the same commit is the only version where the tree cannot drift back into two implementations.

## Done when

One commit removes the old package and adopts the new one under its name together with the contract and door changes that depend on it; the gates name one package, not two; the application's import specifiers are byte-identical before and after; no parity specifier, alias or second door survives; the build-only rows that hold the new door to the names the application imports (the derived door contract test and the knip prod row) are deleted or repointed in the same commit; the test-only `inferenceRuntime` seam in `packages/server/src/entry/compose/services.ts` and the old package's import there are deleted; every server site, contracts member and client label a build lane deferred to the swap is moved in the same commit, starting with the `sibling-route` explain source and its client label from the 4668 lane report, the client typing from the 4670 lane report, and the pinned-route Auto offer (contracts key, error-mapping producer, client action) from the 4641 lane report, which closes 4641; the whole tree is green at that commit and green at the push; and the harness is either deleted with the swap or kept only where its fixtures document a shape.

## Evidence

Filled at landing: what ran and where its output is.

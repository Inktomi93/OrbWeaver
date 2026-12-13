---
kind: work
status: open
updated: 2026-12-09
priority: P3
challenge: C
scores: 2,0,1,1,1
area: inference
plan: package-and-domain-layering
---

# Inside inference, callers import each contract file directly, and only the package root reads the contract barrel

## What

`packages/inference/src/contract/index.ts` is the deliberate subset the package root forwards (`tooling/src/floor/shared-facts/inference-tiers.ts`, the module-shape header: each `contract/` file is its own module). Inside the package, backends, roles, capability, `plan/media.ts` and `plan/tokens.ts` import through it instead of the file that declares each name. Repoint every internal import to its declaring contract file with a codemod, keep the barrel, and add a dependency-cruiser rule that only `packages/inference/src/index.ts` may import `contract/index.ts`. Evidence: a module-level dependency-cruiser graph of `packages/inference/src` (JSON export, collapsed per module).

## Why

Every internal caller of the barrel depends on every contract file it forwards, which hides the real coupling, and no rule catches it because a file under a grouping area counts as a door.

## Done when

No inference file but the package root imports `contract/index.ts`, and a dependency-cruiser rule refuses any other importer.

## Evidence

Filled at landing: what ran and where its output is.

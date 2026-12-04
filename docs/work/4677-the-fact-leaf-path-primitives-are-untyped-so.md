---
kind: work
status: open
updated: 2026-12-04
priority: P2
challenge: B
scores: 2,1,1,2,2
area: client
plan: model-facts
---

# The fact-leaf path primitives are untyped, so every catalogue that uses them drifts silently

## What

`FactLeaf.path` is `string` (`packages/client/src/lib/fact-types.ts:82`) and `readPath(root: unknown, path: string): unknown` (`features/credentials/lib/connection-fact-model.ts:83`), so a pointer into a typed shape is a string that nothing checks. `estimatedBy` and `derivedBy` are strings too (`fact-types.ts:89,93`). Every catalogue built on them inherits that: `ENDPOINT_FEATURE_LEAVES_BY_FIELD` is total over `keyof Required<EndpointFeatures>` yet its rows carry hand-written paths like `sleep.isSleepingPath` and `concurrency.embed`, and the capability rows carry `generation.context.windowEstimated`. A renamed or deleted leaf leaves the pointer resolving to `undefined` with no type error and no runtime error.

## Why

The repo already has both halves of the mechanism and uses them one file apart. `packages/client/src/features/preset/lib/sampling-knob-catalog.ts:9-30` derives its key set from the `Sampling` shape and types each path as a template literal, so a knob cannot exist without a spec and a path cannot be misspelled; and `ENDPOINT_FEATURE_LEAVES_BY_FIELD` proves totality with `Record<keyof …>` the way `satisfies Record<WorkloadKind, …>` does. The defect is that the leaf primitives never picked up either device, so the catalogues look checked and are not.

## Done when

`FactLeaf` is generic over its root shape and names its leaf with a **typed key chain** — a readonly tuple of keys, never a dotted string — so a catalogue row cannot name a leaf its root does not have; `readPath` is generic over the root and the key chain and returns the leaf's own type instead of `unknown`; the feature catalogue, the capability catalogue and the quirk rows all compile against their roots; `estimatedBy` and `derivedBy` are gone rather than typed; a renamed leaf fails `tsc` in every catalogue that named it, proved by renaming one in a type test; and a runtime test still enumerates the zod leaves so a derivation that is merely believable cannot pass. The key set is derived the way `sampling-knob-catalog.ts:9-30` derives its own — a mapped type over the shape — while the leaf itself is addressed by key rather than by that file's template-literal string.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,2,1,1,2
area: inference
plan: model-facts
---

# The inference door only re-exports and its composition root holds no logic

## What

A server domain's `index.ts` only re-exports and its `service.ts` wires with zero logic (`docs/law/Core-0-Architecture-and-Structure.md` §4). `packages/inference/src/index.ts` is the door, the composition root and logic at once: `createInferenceRuntime` beside `requireOwned`, `fillStatedLane`, `withStatedLane`, `detectStorePrefixes` and the catalog refresh. The door also exports runtime functions straight from `plan/`, `roles/` and `backends/` (`cacheDepthCovering`, `supportsToolInputExamples`, `claudeRuntimeScopeOf` among them), while `docs/law/Tier-3b-Providers.md` §5 calls `createInferenceRuntime` the one surface. Move each helper to the tier that owns it, keep `createInferenceRuntime` to wiring, and for each runtime export of the door decide: pure and homed in `@orb/contracts` or `@orb/kit`, behind the runtime, or a door export the law names.

## Why

Owner asked whether inference keeps the same cake as the domains (deja:46c4a72e). A door that holds logic and forwards backend functions makes the backend seal and the one-surface rule true by name only.

## Done when

`packages/inference/src/index.ts` holds re-exports and the composition root only; every former helper sits in its owning tier under the tier rules; each runtime export of the door has a recorded reason in `docs/law/Tier-3b-Providers.md` §5 or has moved; `pnpm depcruise` and the inference tests pass.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 2,0,1,1,1
area: inference
plan: model-facts
---

# The inference package re-exports its contract types from the files that use them

## What

Implementation files under `packages/inference/src` carry `export type { ... } from` statements that forward `contract/` types no file imports through them, and a few that are read through the forwarder (`ProviderLogger`, `Evidence`, `RouteKey`). `src/deps.ts` is the same shape at the root: a pure forwarder of `contract/runtime.ts` that nothing outside the package can import, read by in-package files instead of the home. Ruling: delete `deps.ts`, let `index.ts` forward the port types like every other door type, and amend ADR 0015 and `docs/law/Tier-3b-Providers.md` §6 in the same commit. Sites: `reports/lanes/2026-12-05-inference-alias-audit.md`, kind 1c and the deps fork.

## Why

One home per concept: each forward is a second door to a type, and knip's production config does not report it.

## Done when

No implementation file re-exports a type it does not declare, `deps.ts` is gone with ADR 0015 and Tier-3b §6 amended, readers import from `contract/`, `@orb/contracts/inference` or `@ai-sdk/provider`, the touched reach rows follow, and typecheck and the inference suites pass.

## Evidence

Filled at landing: what ran and where its output is.

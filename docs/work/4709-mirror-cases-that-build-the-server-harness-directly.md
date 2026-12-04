---
kind: bug
status: open
updated: 2026-12-04
priority: P1
challenge: B
scores: 2,1,2,2,1
area: inference
plan: model-facts
---

# Mirror cases that build the server harness directly still run the old inference runtime

## What

Under `tests/inference-next/`, mirror cases that call `createServerHarness` directly fall back to `createInferenceRuntime` from the old package at `packages/server/src/entry/compose/services.ts` (`deps.inferenceRuntime ?? createInferenceRuntime`). Only `tests/inference-next/roles/runtime.fixtures.ts` passes the new factory. Route every mirror case through the new runtime. Review: `reports/code-reviewer/2026-12-04-model-facts-scaffold-parity.md` F1.

## Why

The mirror is claimed to prove the rebuilt package, but those cases stay green when the new package is broken; poisoning the old factory fails them all.

## Done when

Poisoning the old package's runtime factory fails no `tests/inference-next` case, and poisoning the new one fails every case that drives a runtime.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# The agent-sdk session tests catch the surviving mutants in turn input, frames and the store

## What

The 0150 review's mutation run left survivors at `turn-input.ts:232`, `turn-input.ts:235`, `frames.ts:184-185`, `frames.ts:218` and `store.ts:338-339` under `packages/inference/src/backends/agent-sdk/`. The `frames.ts:218` one means a reseed or rewind can duplicate the context reminders unseen, because only `append` dedups by uuid, not `replace`. Add tests that kill each, and take the runtime attachment shape in `session-cache-lineage.test.ts` from a recorded runtime entry instead of a hand-built one. Also restore the orphaned `formatSpend` doc at `tooling/src/cache-check/lib/verdict.ts:136`.

## Why

Review `reports/code-reviewer/2026-12-11-0150-review.md` P3 findings: these lines can break with no test going red (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

`pnpm test:mutation` over those lines leaves no survivor, a reseed after a rewind carries each reminder once, and `formatSpend` has its doc.

## Evidence

Filled at landing: what ran and where its output is.

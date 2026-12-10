---
kind: work
status: open
updated: 2026-12-10
priority: P3
challenge: C
scores: 1,0,1,1,0
area: inference
plan: model-facts
---

# Three proved-unreachable branches in the inference backends are closed by deletion or by a type

## What

Close three branches no producer reaches. The cache breakpoint planner's separate static-system count in `packages/inference/src/backends/wire/cache-control.ts` always adds zero, because `buildWirePlan` opens with the system row whenever the static half is non-empty; collapse it and drop the now-unused argument. The scheduled local-light cache's `.catch` on its enqueued text batch in `packages/inference/src/backends/local-light/scheduled-cache.ts` never fires, because the batch settler catches its whole body; delete it. The logit-bias word loop in `packages/inference/src/backends/openai-compat/tokens.ts` guards a missing bias value that cannot occur, because every answer names a word taken from the bias keys; carry each word's value with it so the type, not a runtime check, closes the case.

## Why

Unreachable branches read as handled cases and invite the next reader to defend them; house law closes an impossible case with a type or a deletion.

## Done when

The three branches are gone, the bias loop narrows on the answer alone with a value the type proves present, the lexicon contract states one answer per requested word, and the cache-control, scheduled-cache and tokenize-bias suites pass unchanged.

## Evidence

Filled at landing: what ran and where its output is.

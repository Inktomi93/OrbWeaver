---
kind: bug
status: open
updated: 2026-12-06
priority: P3
challenge: A
scores: 1,2,2,2,2
area: stats
plan: model-facts
---

# Estimated spend has no provenance on rows older than 0049, and three stats readouts inherit the gap

## What

Bundle from the model-facts review. (a) The four `estimated_cost_usd` columns are `NOT NULL DEFAULT 0` (`packages/db/src/schema/stats.ts:123,174,227,269`) and `analytics-view-model.ts:325` marks a figure estimated only when the share is above zero, so every pre-migration rollup asserts measured for spend this app estimates by default; `0049` backfills nothing. (b) `packages/inference/src/index.ts:294-304` with `resolve-task.ts:412-418`: a fact reader that joins another warm's in-flight fetch is registered inside the warm, so `tellFactReaders` misses it and its owner gets no `connectionFactsChanged` until the next revision. (c) `tests/support/node/chat/metered-room.ts:37-39` restates the per-token price, so three tests assert plumbing rather than pricing. (d) Auditor finding relayed by the owner (deja:46c4a72e-b143-4127-90fd-269d7193fc55): the portable imagery schema (`packages/contracts/src/imagery/portable.ts`) admits a usage with `costProvenance: "estimated"`, restore stores it, and `imageGenerationSpendDelta` folds it as measured, so an imported estimate reads as exact at once, though live image generation cannot produce an estimate.

## Why

All three are the estimated surface reading as exact: a default rendered as measured, a change notice that arrives one revision late, and a test that cannot see a rounding error because it recomputes the same formula it is checking.

## Done when

A pre-0049 readout says unknown rather than measured (nullable columns with no default, or a stated migration header that keeps zero from rendering as measured); a reader that joins an in-flight warm is told when that warm finishes; the pricing cases assert the literal dollar figure beside the constant; the portable imagery schema admits only the image usage shape live generation produces, so an estimated image cost is refused or read as estimated on restore, with a case through the production import.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# The ip12 stream and warm fixes close their review P3s and hazards

## What

Review follow-ups from `reports/code-reviewer/2026-12-11-ip12-review.md`. (1) `drainStream` in `packages/inference/src/backends/language-model/stream.ts` cancels its source, but no test fails when that cancel is removed, because the turn abort also cancels the body; add a unit case where the fold throws and the source's `cancel` must run. (2) A stale comment in `tests/inference/catalog/mirror-races.int.test.ts` points at a cancel case that is not in that file. (3) Nothing ties the `signal` of `Mirror.warm` to the signal its fetch dials under; make the type carry it. (4) Suspicion: a 429 whose body tears loses `Retry-After` and the request id, so a retry waits the default backoff; prove or close it. The two readers that rely on the turn abort, `sseFromNdjson` and `reshapedStream`, belong to 5313.

## Why

A fix no test can fail regresses silently, and an untied signal drifts the next time someone adds a warm caller.

## Done when

Reverting the `drainStream` cancel turns a test red; the comment matches its file; the warm signal is tied by type; the 429 tear suspicion is proven with a test or closed with evidence.

## Evidence

Filled at landing: what ran and where its output is.

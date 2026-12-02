---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tests
lane: tail-work
plan: buddy
---

# A corpus publish under stalled calls spends a different rate-limit token than a plain one

## What

`tests/support/node/corpus-determinism.int.test.ts:192` compares four publishes of one tree and expects byte-identical fixtures. The stalled-call variant differs in `rate_limit_buckets`: same key `general:…:1750003800000`, count **58** on one publish and **57** on the other.

That is one token of drift between a plain publish and one whose internal tRPC calls wait before they run — the counter moved with the publish's timing rather than with injected time.

## Why

The committed corpus fixture is compared byte-for-byte and republished whenever a contract changes; a counter that moves with wall-clock stall time makes the fixture depend on how long a call took, so two correct publishes can disagree and the deterministic corpus stops being a fixed input.

## Done when

A plain publish and a stalled-call publish consume the same rate-limit tokens for the same key; the case at `corpus-determinism.int.test.ts:192` is green unmodified, and a second run in either order stays green.

## Evidence

Filled at landing: what ran and where its output is.

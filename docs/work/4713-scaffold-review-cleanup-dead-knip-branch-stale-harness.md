---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: D
scores: 0,0,0,1,0
area: tooling
plan: model-facts
---

# Scaffold review cleanup: dead knip branch, stale harness comment, and a false range claim in the arbitraries

## What

From `reports/code-reviewer/2026-12-04-model-facts-scaffold-parity.md` F6: the empty-tree branch in `knip.ts` is dead now that the package has files; the comment in `tests/inference-next/parity/harness.ts` describes behaviour it lacks; `tests/support/node/arbitraries/inference.ts` claims the schema forbids an inverted range and it does not. Also check the report's three unconfirmed suspicions: the test-only `inferenceRuntime` seam in production code, a window at or below zero accepted, and the missing classification test owed by the scaffold.

## Why

Dead branches and false comments mislead the next cold reader of the parity harness.

## Done when

The dead branch and stale comment are gone, the arbitrary generates only valid ranges or the schema refuses an inverted one, and each suspicion is confirmed and fixed or refuted with evidence.

## Evidence

Filled at landing: what ran and where its output is.

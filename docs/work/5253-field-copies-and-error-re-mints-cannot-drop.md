---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# Field copies and error re-mints cannot drop a field

## What

From the pattern mining in `reports/code-reviewer/2026-12-11-inference-pattern-mining.md` (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Close two recurring defect shapes with types: a field-by-field copy annotated as a mapped type over the copied keys (the live site `packages/inference/src/roles/chat-request.ts:44`), and every `ProviderError` re-mint going through `carried()`; plus one retry-policy table per error kind read by the `ProviderError` constructor.

## Why

Eleven confirmed findings were copies or re-mints that dropped a field, and three were producers of one error kind disagreeing on retry.

## Done when

- [ ] A copy that misses a key fails `tsc`, and a re-mint outside `carried()` has no path.
- [ ] Retry for a kind comes from one table, and the error suites pin each kind's policy.

## Evidence

Filled at landing: what ran and where its output is.

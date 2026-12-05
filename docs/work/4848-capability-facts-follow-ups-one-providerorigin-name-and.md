---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# Capability-facts follow-ups: one ProviderOrigin name and a sampler coverage suite that sees a broken match

## What

Two types share the name `ProviderOrigin`: `packages/contracts/src/inference/provider-id.ts` and `packages/inference/src/contract/runtime.ts`; rename one. `tests/inference/conformance/sampler-coverage.suite.int.test.ts` cannot see a broken route match: with the authored-origin check disabled the authored set reached built-in rows and the suite stayed green, because both sides of each case go through the same lookup, and its family cases have no non-empty control. Assert each case against an expected set the suite states, not one read through the same lookup. Source: `reports/code-reviewer/2026-12-05-capability-facts.md`.

## Why

Two types with one name invite the wrong import, and a test whose expectation comes from the code under test cannot fail.

## Done when

One `ProviderOrigin` name remains; the coverage suite goes red when the origin check is disabled and when a family case comes back empty.

## Evidence

Filled at landing: what ran and where its output is.

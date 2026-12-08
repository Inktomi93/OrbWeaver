---
kind: work
status: open
updated: 2026-12-08
priority: P2
challenge: B
scores: 2,1,2,1,1
area: inference
plan: model-facts
---

# Field copies fail tsc when a field is added

## What

- `packages/inference/src/plan/sampling.ts` `spellValues` and `spellSampling`: build a typed object, not a `Record<string, unknown>` or `Object.fromEntries` result returned as `ResolvedSampling`.
- `packages/inference/src/roles/chat-request.ts` `toArrayWireChatRequest`: check the copy against `keyof ChatRequestCommon`, so a new field fails `tsc`. Do not spread the input and omit keys: a spread lets a field inference does not model reach the request silently, which reverses the strict-request shape.
- `packages/contracts/src/inference/wire-limits.ts` `countWireSchemas`: merge through a per-field op table keyed by `keyof SchemaWeight`.

## Why

The compiler accepts a string under a sampler knob, and a new request or schema-weight field is dropped silently.

## Done when

A planted new field, and a planted rename, fail `tsc` at every copy site this item names. A `satisfies` on a literal built from conditional spreads does not count as a check: it never tests the spread keys for excess (`reports/code-reviewer/2026-12-05-inference-pass.md`, A2). Type each spread fragment on its own, or build the bag as a typed value before spreading. Follow the one-projection-per-block ruling in `docs/law/inference-model-facts-detail.md`. Do not use a generic mapped type that loses optionality.

## Evidence

Filled at landing: what ran and where its output is.

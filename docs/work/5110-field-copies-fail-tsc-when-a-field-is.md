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
- `packages/inference/src/roles/chat-request.ts` `toArrayWireChatRequest`: spread the input and omit the named non-request keys, or check the copy against `keyof ChatRequestCommon`.
- `packages/contracts/src/inference/wire-limits.ts` `countWireSchemas`: merge through a per-field op table keyed by `keyof SchemaWeight`.

## Why

The compiler accepts a string under a sampler knob, and a new request or schema-weight field is dropped silently.

## Done when

A plant of a string `temperature` in `spellValues`, a new optional `ChatRequestCommon` field, and a new `SchemaWeight` field each fail tsc.

## Evidence

Filled at landing: what ran and where its output is.

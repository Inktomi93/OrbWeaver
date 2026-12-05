---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: model-facts
---

# The Anthropic refusal reader binds its value types to the SDK metadata type

## What

`packages/inference/src/backends/anthropic-messages/refusal.ts` checks the key names of the refusal metadata against `AnthropicMessageMetadata` but not the value types, so an SDK bump that changes a field's type keeps compiling. 4798 asked for full type binding. Also delete the doc comment left in `packages/inference/src/catalog/endpoint.ts` above `NANOGPT_DETAILED_PATH` when `EFFORT_OFF` moved. Source: `reports/code-reviewer/2026-12-05-inference-pass.md`.

## Why

The witness rule needs a vendor-reported field's type to fail `tsc` when the SDK changes it, not only its name.

## Done when

A planted type change in the SDK metadata type fails `tsc` at the reader; the stray comment is gone.

## Evidence

Filled at landing: what ran and where its output is.

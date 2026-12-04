---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# The Responses route drops an output item type it does not model

## What

`packages/inference/src/backends/openai-compat/responses-dialect.ts` checks frame types but not the item types under `output_item.*`; an unknown item type vanishes and the turn resolves with no error. Walk a total item-type table and refuse an unknown one by name. Review: `reports/code-reviewer/2026-12-04-model-facts-wire.md` P2-1.

## Why

The plan rules that no frame may be swallowed; an unmodelled item is the same silent drop one level down.

## Done when

A case streams an unknown output item type on the Responses route: with content the turn completes with an `unmodelled_wire_field` warning naming the item type and the route; with no content the turn is refused naming them (decision 18 as amended).

## Evidence

Filled at landing: what ran and where its output is.

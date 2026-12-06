---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,0,0,1,1
area: client
plan: model-facts
---

# Model-facts surfaces read in plain words

## What

P3 bundle from the batch-2 UX review (`reports/ux-reviewer/2026-12-06-batch2-model-facts.md`, F13 to F16): the new endpoint-feature editor rows `reasoningItemReplay` and `providerItemReplay` show a bare "not set" and raw enum options (`packages/client/src/lib/endpoint-feature-leaves.ts`); the replay drop witness says "from an earlier turn" about the same turn's previous tool step (`packages/inference/src/plan/turns.ts`); the preset readout says "chat role" three times; the Needs chip stays silent when the role is blocked (`packages/client/src/components/connection-role-slot.tsx:478-483`).

## Why

Each one makes a model-facts surface harder to read than it needs to be.

## Done when

Each listed spot reads in plain words with option labels from one table, the witness names the step or turn correctly, and the Needs chip states the blocked role; the existing CTs or a new one pin each.

## Evidence

Filled at landing: what ran and where its output is.

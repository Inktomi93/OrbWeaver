---
kind: work
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,2,2,1,1
area: inference
plan: model-facts
---

# Plan axes read one permission order, one drop table, one planner per prefill mode and one vehicle table

## What

- `packages/inference/src/plan/compose.ts:383` `PERMISSION_TRAITS`, `:395` `FALLBACK_PERMISSIONS`, `:769` `structuredFitFor`: one permission order read by `composeTurn` and the preview.
- `packages/inference/src/plan/compose.ts:632` `STATED_DROPS`: total over the warning codes, with `null` for a code that is no drop.
- `packages/inference/src/plan/sampling.ts:49` `OPTION_KNOBS`, `:59` `OPTION_VALUES`: build the value projection from the knob list.
- `packages/inference/src/plan/turns.ts:179` `TURN_PLANNERS`, `:122` `stampedTurns`: one table entry per `PrefillMode` that says what it stamps.
- `packages/inference/src/plan/reasoning.ts:778` `anthropicEffortOf`, `:822` `googleSpelling`: build the level text from `ANTHROPIC_EFFORTS` and `GOOGLE_THINKING_LEVEL`.
- `packages/inference/src/backends/anthropic-messages/chat.ts:134` `anthropicStructuredOptions`, with the same `vehicle === "response-format"` choice at `openai-compat/chat.ts:120`, `openai-compat/responses.ts:122`, `v4/options.ts:59`, `plan/reply.ts:239`, `plan/structured.ts:171,227`: one total table over `StructuredVehicle`.
  P3 pointers: reports/inference-crunch/shard-1.md lines 25-26; reports/inference-crunch/shard-7.md lines 41-46; reports/inference-crunch/shard-8.md lines 15, 17, 37, 41-49, 75-91, 115-119

## Why

The preview and the turn agree on candidate order only by hand, a new drop code or prefill mode compiles with no rule, and a new structured vehicle falls into the tool branch at every site.

## Done when

Plants of a new `PrefillMode`, a new `StructuredVehicle` and a new `*_dropped` warning code each fail tsc, and a reordered `FALLBACK_PERMISSIONS` leaves `structuredFitFor` agreeing with `composeTurn` in a test.

## Evidence

Filled at landing: what ran and where its output is.

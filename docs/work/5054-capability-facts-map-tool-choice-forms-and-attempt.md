---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: C
scores: 2,1,2,0,0
area: inference
lane: wt/agent-aee054ad8b9a0c203
plan: model-facts
---

# Capability facts map tool-choice forms and attempt outcomes through total tables

## What

- `packages/inference/src/capability/floor.ts:105` `applyServerToolChoice`, `:122` `routeToolChoice` and `packages/inference/src/capability/sources/advertised/openrouter.ts:85` `toolFactsOf`: one `Record<ToolChoiceForm, …>` from each form to its tools cell, with `ServerToolChoice` (`packages/inference/src/contract/capability.ts:23`) keyed by `ToolChoiceForm`.
- `packages/inference/src/capability/record.ts:689` `attemptsAt`: pass `attempt.outcome` through typed, as `frozenFact` and `rawOf` do.
  P3 pointers: reports/inference-crunch/shard-1.md lines 9, 10, 20-24, 27-39; reports/inference-crunch/shard-5.md lines 16, 20, 24, 91-107; reports/inference-crunch/shard-6.md line 33

## Why

A new `TOOL_CHOICE_FORMS` member or a new non-value `AttemptOutcome` compiles and is dropped or relabelled `catalog-miss`.

## Done when

A plant that adds a member to `TOOL_CHOICE_FORMS` fails tsc at the form table, and a plant that adds an `ATTEMPT_OUTCOMES` member fails tsc at `attemptsAt`.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 1,2,1,2,1
area: inference
lane: wt/agent-a5ad4b532a94a1410
plan: model-facts
---

# Cross-route live oracle judges the planner's chosen axes, not a copy of its conflict table

## What

Rewrite the expected view in `tests/inference/live/cross-route.fixtures.ts` (`forcedChoiceOf`, `expectedReasoning`, `refusedBeforeSend`, `reasoningFacts`) so it judges the sent wire body against the axes `composeTurn` chose for that turn and route, or against stated values per turn and route, instead of restating the conflict table rows from `plan/compose.ts`.

## Why

The live cross-route suite re-derives the planner's rules, so a wrong conflict row agrees with itself and the live run stays green; the file's own header says it must not copy them. Found by the inference test audit and confirmed by the lane fixing it.

## Done when

No conflict rule is restated in the fixtures; a planted wrong conflict row turns the offline replay of the suite red; one live run under a dollar passes.

## Evidence

Filled at landing: what ran and where its output is.

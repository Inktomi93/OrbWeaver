---
kind: work
status: open
updated: 2026-12-08
priority: P2
challenge: B
scores: 2,2,2,1,1
area: inference
plan: model-facts
---

# The agent-sdk seed applies the shared same-role and system-row rules

## What

- `packages/inference/src/backends/agent-sdk/turn-input.ts` `seedTurnsFor`: form frames from the role floor step's output (`floorHistoryOf` and `flooredRowsOf` in `packages/inference/src/plan/role-floor.ts`), which already applies `sameRoleRuns` and `systemRowFolds`. Pass agent-sdk's own per-role carriage. Do not write a third run fold beside SHAPE and the step, and do not call `sameRoleRuns` directly from the backend.
- `turn-input.ts` `extractTrailingSystemRows`: decide which system rows lift to the hook from the same step output, not from a walk past the chat engine's trailing nudge.
- `packages/inference/src/backends/agent-sdk/session/frames.ts` `mergeRuns` and its three comparators: delete them once the seed reads the step's runs. This takes the last bullet of 5114.

## Why

The seed re-derives runs and system-row placement by hand and encodes the chat engine's history layout, so it can diverge from SHAPE and the role-floor step.

## Done when

A turn-input test with a non-joining same-role pair and a `[system, user]` tail shows the seed matching the role-floor step's runs and folds, red first against the current code.

## Evidence

Filled at landing: what ran and where its output is.

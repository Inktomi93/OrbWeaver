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

- `packages/inference/src/backends/agent-sdk/turn-input.ts` `seedTurnsFor`: form frames from `sameRoleRuns` (`packages/contracts/src/inference/capability/reads.ts`), so a row that keeps its own message keeps its own frame.
- `turn-input.ts` `extractTrailingSystemRows`: decide which system rows lift to the hook through `systemRowFolds`, not a walk past the chat engine's trailing nudge.

## Why

The seed re-derives runs and system-row placement by hand and encodes the chat engine's history layout, so it can diverge from SHAPE and the role-floor step.

## Done when

A turn-input test with a non-joining same-role pair and a `[system, user]` tail shows the seed matching the role-floor step's runs and folds, red first against the current code.

## Evidence

Filled at landing: what ran and where its output is.

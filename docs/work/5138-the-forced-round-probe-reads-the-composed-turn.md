---
kind: bug
status: open
updated: 2026-12-08
priority: P2
challenge: B
scores: 2,1,2,1,2
area: inference
plan: model-facts
---

# The forced-round probe reads the composed turn with the round's own params

## What

`forcesToolRound` in `packages/inference/src/roles/chat-rounds.ts` probes with empty params and judges the tools planner (`planTools`) alone. The real round sends the RPG state round's intent (`stateRoundIntent` in `packages/server/src/domain/rpg/tools/rounds/round-connection.ts`: effort and thinking budget), and `composeAskOf` runs the conflict table, whose thinking rows (`thinking-forced-choice`, `manual-thinking-forced-choice`) send the forced choice as `auto`. Take the caller's params in the probe and read the composed turn's `tools.choice` on the selected route, so the probe and the wire cannot disagree. Pass the round's intent from `packages/server/src/domain/rpg/tools/rounds/structured.ts`.

## Why

When thinking downgrades the forced choice, the probe still answers forced, so `fallbackStateRound` in `packages/server/src/domain/rpg/substrate/readonly-axis.ts` skips its structured retry and a round the model answered without a call loses its state capture.

## Done when

A red-first test on a route whose thinking row withdraws the forced choice: the probe answers false with the round's thinking params and true without them, and the state round falls back to its structured retry when the downgraded round returns no usable call.

## Evidence

Filled at landing: what ran and where its output is.

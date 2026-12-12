---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: B
scores: 1,2,1,1,2
area: inference
plan: inference-flow
---

# Turn asks close their last preview-against-send gaps

## What

Leftovers from 5369 in `reports/lanes/2026-12-12-rb30-turn-asks.md`: flipping `terminal: false` to true in `buddyTurnAsk` survives, since no row refuses terminal tools on one route only; `wordStatus` asks with `BREAKERS_AS_WRITTEN` and no custom stops because no macro context exists at that read; the rpg tool round's route is asked without its tool definitions because `cheapRoundTools` depends on the route's features, so route and tool list depend on each other and need a ruling on which is fixed first; no turn-route suite asks a chat turn with a response format on a split row.

## Why

Each is a place a preview or probe can still answer for a request the send does not make.

## Done when

Each gap has a red case or a recorded ruling, the buddy terminal mutant is killed, and the rpg tool round asks with the tool list it sends.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: B
scores: 1,1,1,1,2
area: rpg
plan: inference-flow
---

# The rpg round intents come from one round builder

## What

`stateParamsOf` and `roundIntentOf` in `packages/server/src/domain/rpg/tools/rounds/round-connection.ts` build the round and turn intents in two halves that each probe and send read partly. Give the rpg rounds one builder whose value both the probe and the send read; coordinate with 5369, which mints the door's input per send family. Source: `reports/lanes/2026-12-12-cs27-seams.md` drafts.

## Why

Two partial builders for one round let the probe and the send disagree, the defect class 5369 closes.

## Done when

One rpg round builder feeds both the route probe and the send, and a composed case shows the probe's route equals the sent route.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: open
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# Thinking carried across turns reaches compatible routes and the buddy loop

## What

From the routers2 lane: within one tool loop a compatible route now replays the model's plain thinking text, but carry across turns of a chat still drops it, and the buddy loop drops it both ways. Carry stored plain thinking into later turns where the route states replay, through the same carry the native wires use.

## Why

Kimi, GLM, MiniMax and MiMo require their prior reasoning back, so a multi-turn chat on a router loses it and degrades those models.

## Done when

A two-turn chat on a replay route sends turn one's thinking back on turn two, the buddy loop does too, and each case goes red when the carry is removed.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: B
scores: 1,2,2,1,2
area: server
lane: round-gate
plan: buddy
---

# A Den chat round has no ceiling and loses its record when the wire maxes out

## What

`packages/server/src/domain/buddy/verbs/chat.ts`'s `runRound` has no `afterRound` gate. When the Agent SDK wire reports `error_max_turns`, the round ends with no stored step and no spend charge — the same loss 4604 fixed for a build step, which now stops at `BUDDY_ROUNDS_MAX` and keeps its rounds and usage.

## Why

A chat turn is the other path through the same runner. Leaving it ungated means the ceiling fix covers builds and not replies, and the lost round is invisible until someone reads the transcript and finds the turn missing.

## Done when

`runRound` shares the build's round gate (or a named equivalent), a chat turn past it stops with the same named outcome, and the test proves the round's transcript and usage survive the stop.

## Evidence

Filled at landing: what ran and where its output is.

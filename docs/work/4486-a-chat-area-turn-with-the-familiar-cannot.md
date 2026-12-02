---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 1,1,1,2,2
area: server
lane: turn-semantics
plan: buddy
---

# A chat-area turn with the familiar cannot be cancelled

## What

The buddy's chat-area turn passes a never-aborted signal (`domain/buddy/verbs/chat.ts:162`), so once it is running nothing can stop it — not the workloads cancel path, not the Den. Every other turn in the tree takes the caller's signal.

## Why

A turn the person cannot stop is the one control every harness offers, and it holds a worker while it runs.

## Done when

The chat-area turn takes the caller's signal end to end, a cancel stops it and the model is told (or the run ends as cancelled), and a test cancels mid-turn and asserts the run ended rather than completing.

## Evidence

Filled at landing: what ran and where its output is.

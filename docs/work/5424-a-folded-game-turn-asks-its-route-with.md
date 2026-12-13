---
kind: bug
status: open
updated: 2026-12-13
priority: P2
challenge: C
scores: 1,1,1,1,1
area: chat
plan: inference-flow
---

# A folded game turn asks its route with the fold's own terminal tools

## What

A folded rpg game turn asks the fold's route with a stand-in tool, so on a row with a strict-tool ceiling, the real state tools break the ceiling and fail the whole turn as uncomposable (strict-tools 6 over a limit of 1), where the fold should have been withheld. This is the same kind of bug 5384 fixed for the rpg round. Found by the cb-inference lane while probing the null tool channel.

## Why

On a connection with a strict-tool limit, an rpg game turn fails outright instead of falling back.

## Done when

On a row whose strict-tool ceiling the state tools exceed, a folded turn asks its route with the tools it would send, takes the post-commit round with a named fallback, and the reply lands, shown by a case.

## Evidence

Filled at landing: what ran and where its output is.

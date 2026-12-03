---
kind: work
status: doing
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,2,2,1,1
area: server
lane: mutation-gaps
plan: buddy
---

# agent-tools' cancel and cap branches cannot be entered by a test seam

## What

`verbs/agent-tools.ts`'s uncovered mutants are the no-run branch, the cancel between a stored reply and the model call, and the commit catch that needs the persistence caps to fire. The seam aborts the send before a cancel can land, and the cap cases need limits no door injects.

## Why

A user pressing Stop is the one action these branches guard. A stop that races a stored answer is exactly the case the classification work cared about, and today it is only argued about.

## Done when

A seam lands a cancel between the stored reply and the call, the cap paths are reached through injected limits, and each formerly uncovered mutant is killed or recorded equivalent with the reason no door can produce the state.

## Evidence

Filled at landing: what ran and where its output is.

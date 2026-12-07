---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,0,1,1,0
area: client
plan: model-facts
---

# Settings restore and declared price leftovers

## What

From the client2 lane: tolerant array settings leaves drop bad elements silently on restore, with no note; Reset on one adopted price part leaves the other declared parts in place.

## Why

A restore that drops data with no note breaks the witness rule, and a partial reset leaves a price the user thinks they cleared.

## Done when

A restore names each dropped element in its notes, and Reset clears every declared part it adopted, each with a red-first case.

## Evidence

Filled at landing: what ran and where its output is.

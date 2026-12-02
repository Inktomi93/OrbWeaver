---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: server
lane: tail-work
plan: buddy
---

# The loop and the workbench still cite board numbers whose items are gone

## What

The cite sweep landed 43 comment lines, but left `packages/server/src/domain/buddy/verbs/loop.ts`'s 22 cites (deferred at the lane's ceiling), `packages/workbench/src/contract/index.ts:29` (`4442`) and `packages/workbench/src/run.ts:14` (`4496`). A landed item's file is deleted, so each of these points at nothing the board can answer.

## Why

The scan added for 4594 now has named files per tree; these three are the surface it still flags, and a gate that names them is only useful if they get fixed.

## Done when

The loop and the two workbench cites name the work in words or a tracked record, and the cite scan passes over the whole tree with no file exempted.

## Evidence

Filled at landing: what ran and where its output is.

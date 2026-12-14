---
kind: tooling
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a3320e80833efcaef
plan: unwired-code
---

# The apart worlds' compiler work counts in each scan's timing

## What

Worlds opened beside the main world (`NativeWorld.openBeside`, the apart opens in `tooling/src/unwired/graph/build.ts` and `judge.ts`) now beat, but their compiler requests and server time are not timed, so a scan's compiler totals omit them.

## Why

A slow apart world would show as unexplained wall time with no compiler cost beside it.

## Done when

A scan's compiler totals include every world it opened, with a case on a world opened beside the main one.

## Evidence

Filled at landing: what ran and where its output is.

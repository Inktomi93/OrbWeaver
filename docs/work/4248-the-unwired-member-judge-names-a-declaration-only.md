---
kind: tooling
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: tooling
lane: wt/agent-a6cdc097c3e7fa7de
plan: unwired-code
---

# The unwired member judge names a declaration only a separate program holds

## What

The member judge throws "has no name" on a declaration that only a separate program holds, because `Sources.name` in `tooling/src/unwired/graph/judge.ts` reads only the merged program.

## Why

Root modules loaded by a separate program now count as product, so their members reach the judge, which crashes instead of judging them.

## Done when

The judge names a declaration from whichever program holds it, and a planted separate-program member is judged with no throw, red on today's judge.

## Evidence

Filled at landing: what ran and where its output is.

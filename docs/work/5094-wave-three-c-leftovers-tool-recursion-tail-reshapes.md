---
kind: work
status: doing
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a9e90036380ed116e
plan: custom-endpoints
---

# Wave three c leftovers: tool-recursion tail reshapes, param reads after an auth change, and copied test values

## What

These are the wave three c review P3s (`reports/code-reviewer/2026-12-07-wave3c.md`) that no fix leg took:

- A tool-recursion request reshapes its tail note on OpenRouter claude-opus-5. The new body is legal, but the turn now raises a notice and misses the cache. Have the recursion build its tail at the floor, so that nothing reshapes.
- Stored declared params ride with no auth check on read (`resolve/resolve-task.ts:371`). An admin or plugin row whose auth changes keeps sending them. Gate the read on `auth: endpoint`.
- Two mutants survive in `packages/server/src/domain/connection/substrate/declared-params.ts:45`. `own-routes.int.test.ts:319` holds a hand copy of a production value. `connection-refusal.dom.test.ts:52-62` asserts copy strings. Fix each.

## Why

These are small gaps that the wave three c review found, and no lane fix leg covers them.

## Done when

A tool-recursion turn on OpenRouter Claude raises no reshape warning. Params on a row whose auth is no longer endpoint are not sent. Each case is proved red first, and the listed test gaps are closed.

## Evidence

Filled at landing: what ran and where its output is.

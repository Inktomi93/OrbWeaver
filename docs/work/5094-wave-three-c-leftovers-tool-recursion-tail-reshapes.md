---
kind: work
status: doing
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-aaa0df120d3777937
plan: custom-endpoints
---

# Wave three c leftovers: tool-recursion tail reshapes, param reads after an auth change, and copied test values

## What

These are the test gaps from the wave three c review (`reports/code-reviewer/2026-12-07-wave3c.md`) that no fix leg took:

- Two mutants survive in `packages/server/src/domain/connection/substrate/declared-params.ts:45`.
- `own-routes.int.test.ts:319` holds a hand copy of a production value.
- `connection-refusal.dom.test.ts:52-62` asserts copy strings.

The tool-recursion tail moved to 5097. The 5090 resolve-time gate now sends declared params only to an own-server row, which closes the auth-on-read clause.

## Why

These are small gaps that the wave three c review found, and no lane fix leg covers them.

## Done when

Both mutants die under `pnpm test:mutation`. The own-routes case reads the production value. The refusal test asserts codes, not copy.

## Evidence

Filled at landing: what ran and where its output is.

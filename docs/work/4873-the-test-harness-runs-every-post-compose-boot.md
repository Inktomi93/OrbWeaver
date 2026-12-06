---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,1,1,1
area: server
plan: model-facts
---

# The test harness runs every post-compose boot step production runs

## What

From the server-domains lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): the composed test root in `tests/support/node/server.ts` now shares the post-compose seed step with `packages/server/src/entry/lifecycle.ts`, but still skips two other lifecycle steps, `detachStaleSpaceReindex` and `buddy.sweepOrphans`.

## Why

Tests run the product; a step the harness skips is a boot path no test covers.

## Done when

The harness runs the same post-compose steps as lifecycle through one shared call, or each skipped step is recorded with why a test root must not run it.

## Evidence

Filled at landing: what ran and where its output is.

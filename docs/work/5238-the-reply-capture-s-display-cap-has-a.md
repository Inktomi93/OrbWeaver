---
kind: work
status: doing
updated: 2026-12-11
priority: P3
challenge: D
scores: 0,0,1,1,0
area: inference
lane: wt/agent-afb32c4d734c56970
plan: model-facts
---

# The reply capture's display cap has a test

## What

Add a reply-tap case over a 2xx reply longer than `ERROR_BODY_LIMIT` that asserts the captured body is exactly that long.

## Why

The mutant removing `.slice(0, ERROR_BODY_LIMIT)` in `capped-body.ts` survives, so the capture's size cap is unguarded.

## Done when

That mutant is killed by `pnpm test:mutation` on `capped-body.ts`.

## Evidence

Filled at landing: what ran and where its output is.

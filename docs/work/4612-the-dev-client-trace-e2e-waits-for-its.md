---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: D
scores: 0,0,0,1,0
area: tests
lane: test-infra
plan: buddy
---

# The dev-client trace e2e waits for its build to end

## What

`tests/e2e/dev-client.spec.ts` polls for no active builds right after the send, which can pass before the build is listed. Wait on the build's `buildsPhase` reaching ended, as `live-buddy.spec.ts` does.

## Why

The batch's own `buildsPhase` note records this race. The case throws that the send queued no build, or reads an unfinished build's trace.

## Done when

The trace case waits on the build phase, and a run with `E2E_DEV_CLIENT=1` passes it.

## Evidence

Filled at landing: what ran and where its output is.

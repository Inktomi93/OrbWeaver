---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tests
plan: model-facts
---

# Live suites and the SDK room model pick current models

## What

Put the current cheapest model first in each live suite's preference list under `tests/inference/live/` (outside the cross-route suite), and move `SDK_ROOM_MODEL` in `tests/support/node/sdk-scenario.ts` to the current Opus, rerunning the suites that read it.

## Why

The model-id sweep left the live suites, which need vendor keys to verify, and the shared SDK room model, which sits outside its scope.

## Done when

One `E2E_LIVE=1` run passes on the new ids under a dollar, and the SDK room suites pass on the new model.

## Evidence

Filled at landing: what ran and where its output is.

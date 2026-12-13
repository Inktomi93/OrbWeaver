---
kind: plan
status: active
updated: 2026-12-13
rank: 26
---

# Major dependency upgrades land one at a time with their patches re-derived

## Goal

Each boarded major-version move and pin catch-up lands on its own, with every local patch re-derived against the new version and the suites that cover its area passing.

## Shape

One upgrade per batch, ordered by risk, lowest first. For each one: read the changelog through the docs index or webread, re-derive each local patch, upgrade, run the suites for the area that uses it, and record any behavior change.

## Rejected

One line per option and the reason it lost.

## Coupled sites

Every file a lane must touch, one line each.

## Test plan

Each red-first test and its planted control; the suites that run.

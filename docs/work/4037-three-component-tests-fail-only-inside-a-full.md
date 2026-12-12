---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: A
scores: 2,3,0,3,2
area: testing
plan: test-foundation
---

# Three component tests fail only inside a full corpus run

## What

test "the Trust door shows its tab whole in the strip and focuses the ladder" in trust-door-landing.ct.tsx, test "each avatar's reach holds the physical 44px floor, hit whole inside the scroller, covering no bubble point and no other control" in message-avatar-reach.ct.tsx (390 115% text compact echo) and provider-wait-line.ct.tsx fail in a full run of every corpus CT, yet pass alone twice in a row. trust-door-landing also failed in the earlier full run.

## Why

A case that turns red only under load hides whether a real regression is there, and CI shards run under load too.

## Done when

Each case's load dependence is found from its trace in a full run (a timing wait, an animation or a layout read before settle) and fixed, and each passes in two consecutive full corpus CT runs.

## Evidence

Filled at landing: what ran and where its output is.

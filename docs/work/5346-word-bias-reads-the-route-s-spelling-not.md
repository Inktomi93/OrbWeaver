---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# Word bias reads the route's spelling, not only its capability

## What

`wordRowOf` and `wordStatusOf` trust a route's `sampling.logitBias` capability, but an own-server Responses route never spells it (`knobRides` is false), so the status pane and the word row can call a list taken where the send drops it (the drop is still named at send). Read the spelling the composer uses. Source: `reports/lanes/2026-12-11-rv14-route-verdicts.md` leg 4 proposed item.

## Why

The status pane tells the user a list is taken on a route that drops it.

## Done when

A composed `wordLists.status` case on a Responses-only row whose capability states bias reads `not-taken`, red first.

## Evidence

Filled at landing: what ran and where its output is.

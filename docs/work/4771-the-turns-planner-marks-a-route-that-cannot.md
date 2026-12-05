---
kind: bug
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 1,1,1,1,2
area: inference
plan: model-facts
---

# The turns planner marks a route that cannot continue a trailing assistant row as a clean plan

## What

`plan/turns.ts` gives a route that cannot continue a trailing assistant row, such as `/responses`, a demanded `plain-trailing-row` candidate, so compose and the selector read it as a clean composition while the continuation is silently lost. A route that cannot honour a continue should offer that spelling as a fallback with a warning that names the lost continuation, or refuse when the caller required the continue. Then the selector's rule can be the design's general one, demanded before fallback, instead of the narrower rule that only an axis withdrawn outright lets a later route win. Source: the residual lane's report on 4769.

## Why

A continued turn sent on a route that drops the continuation answers as a fresh reply with no warning, and the selector cannot see it.

## Done when

A route that cannot continue offers a fallback with a warning or refuses, the selector prefers a route whose plan uses only demanded candidates, the route-order cases are restated against that, and parity registers the change with its source.

## Evidence

Filled at landing: what ran and where its output is.

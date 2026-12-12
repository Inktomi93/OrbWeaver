---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: B
scores: 2,1,1,1,2
area: inference
plan: inference-flow
---

# Capability and identity close their review P3s and lockstep hazards

## What

Every P3 finding and lockstep hazard in `reports/code-reviewer/2026-12-11-inference-read-1-capability.md` except the o4-mini row (taken by the P2 lane): a guessed window that states its input cap as fact in `capability/floor.ts`, the case-blind comment in `identity/model-key.ts`, the Google cite that contradicts its row, the sibling-route copy against design decision 6, the turns-cell comment in `synthesize.ts`, the second home for sampler spans, the loose `MODES_OF_TYPE` record; and the hand-written model-id regexes across the curated and measured files, which become one typed per-vendor model table every row derives from.

## Why

The hand-written id sets already drifted once (o4-mini fell out of one row); each other line is a law or comment that disagrees with code.

## Done when

Each finding in that report is fixed or ruled with a reason in this item, and the curated rows read model ids from one typed table so a new model cannot be missed in one row.

## Evidence

Filled at landing: what ran and where its output is.

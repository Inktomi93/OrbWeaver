---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 2,1,1,1,1
area: client
plan: unwired-code
---

# The settings catalog enforces its teaching and subcategory rules by type

## What

Make `CatalogLeaf` a union so a keyed leaf must carry teaching copy, close `ConfigSubcategory` so only `configSubcategory` can produce one, and refuse a client teach half when the catalog row has no teach instead of dropping it.

## Why

The settings catalog review found these rules held only by a runtime check and by convention, and a client teach half is silently dropped.

## Done when

`tsc` fails a keyed leaf without teaching copy and a hand-built subcategory, and a client teach half with no catalog teach fails at compose with a test.

## Evidence

Filled at landing: what ran and where its output is.

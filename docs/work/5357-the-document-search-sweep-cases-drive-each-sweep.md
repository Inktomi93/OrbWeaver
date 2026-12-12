---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,0
area: tests
---

# The document search sweep cases drive each sweep instead of polling a ticking clock

## What

`room-document-search-fingerprint-rewrite` and `disabled-member-documents` under `tests/server/domain/search/` advance a clock inside a poll to drive sweeps over real indexing, the shape tf23 removed from `current-document-scope.int.test.ts` (5328) with `startJobs: false` and `runAdmittedWorkload` per sweep (`reports/lanes/2026-12-12-tf23-load-flakes.md`). Move both to the same pattern.

## Why

The same poll shape that flaked under load in 5328 still sits in two siblings.

## Done when

Both cases drive each sweep with `runAdmittedWorkload` and pass ten sequential runs at four workers under normal box load.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: tooling
status: open
updated: 2026-12-12
priority: P3
challenge: B
scores: 2,1,1,1,2
area: tooling
plan: typed-enforcers
---

# One dependency rule keeps every minted value's mint inside its owning module

## What

Three mints landed this week with their own one-off dependency-cruiser rules: `TurnAsk` (mint only in `roles/turn-ask.ts`), `CatalogDial` (`catalog-dial-mint-importers`) and `ModelTableId` (`model-table-ids-minted-in-tables`). Fold them into one convention: a mint module declares its allowed importers in one table in `.dependency-cruiser.ts`, one policy reads it, and the three existing rules become rows. Add the existing private-symbol mints (`WordedIntent`, `TurnRoute`) as rows where a mint function is importable.

## Why

The recurring bug this week was a second place computing a value the first place already decided (preview against send, two hand copies of one shape). A mint closes it per value; a one-off rule per mint drifts.

## Done when

One policy and one table govern every mint's importers, the three one-off rules are deleted, and a planted import of each mint from a non-owner fails depcruise.

## Evidence

Filled at landing: what ran and where its output is.

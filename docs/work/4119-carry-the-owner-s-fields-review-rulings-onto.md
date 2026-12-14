---
kind: tooling
status: open
updated: 2026-12-14
priority: P3
challenge: B
scores: 1,2,0,1,2
area: tooling
plan: unwired-code
---

# Carry the owner's fields-review rulings onto the graph's unjudged rows

## What

The graph engine lists unread members that the owner already ruled on in the fields-review buckets (reports/unwired/fields-review-buckets.json), because most rulings landed as board items rather than per-member entries in tooling/src/unwired/judged-fields.ts, so the graph shows them as never judged.

## Why

A row the owner already ruled on must not come back as a question.

## Done when

Each graph row that appears in the reviewed buckets carries the item or ruling that covered it as a ledger verdict written through `pnpm unwired judge`, or is closed by that item's landing, and a whole-tree graph run lists none of them as unreviewed.

## Evidence

Filled at landing: what ran and where its output is.

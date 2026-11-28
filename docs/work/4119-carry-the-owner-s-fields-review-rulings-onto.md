---
kind: tooling
status: doing
updated: 2026-11-28
priority: P3
area: tooling
lane: wt/agent-ae8c47c6a6f6e206a
plan: unwired-code
---

# Carry the owner's fields-review rulings onto the graph's unjudged rows

## What

The graph engine lists unread members that the owner already ruled on in the fields-review buckets (reports/unwired/fields-review-buckets.json), because most rulings landed as board items rather than per-member entries in tooling/src/unwired/judged-fields.ts, so the graph shows them as never judged.

## Why

A row the owner already ruled on must not come back as a question.

## Done when

Each graph row that appears in the reviewed buckets maps to the item or ruling that covered it, recorded in the judged record or closed by that item's landing, and a whole-tree graph run lists none of them as never judged.

## Evidence

Filled at landing: what ran and where its output is.

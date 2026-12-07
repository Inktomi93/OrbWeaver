---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: D
scores: 1,0,0,1,0
area: client
plan: model-facts
---

# Copy fixes for the cut-audit failure and the rerank fee label

## What

From the final-wave review, for the deferred UX pass: the cut-audit failure says the round failed before any state change, though the primary round's writes landed (`round-log.ts`); the new fee-per-request label is wrong on rerank routes, where the fee is per search unit (`endpoint-feature-leaves.ts`).

## Why

Both tell the user something false about what happened or what they pay.

## Done when

Each text states what happened or what is billed, from a production constant, checked by ux-reviewer.

## Evidence

Filled at landing: what ran and where its output is.

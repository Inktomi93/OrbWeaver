---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 3,2,0,1,2
area: tooling
plan: unwired-code
---

# Judge the unread members the graph finds that the old fields scan never reported

## What

The graph engine reports unread members (write-only, sent-only, read-only and untouched) that the old fields scan never listed, so no review has judged them.

## Why

Unread members are a question about intent: wire, show, keep with a reason, or delete; the owner's standing rulings decide most of them.

## Done when

A judge pass sorts every such row by the standing rulings (owner-rulings memory, judged-fields.ts, deliberate.ts), drafts board items grouped by package for deletes, wiring and collected data to show, and leaves only true product calls for the owner, with the per-row verdicts in a report under reports/unwired/.

## Evidence

Filled at landing: what ran and where its output is.

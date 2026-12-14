---
kind: work
status: open
updated: 2026-12-14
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

A judge pass sorts every such row by the standing rulings (owner-rulings memory and the review ledger's verdicts and covers in `tooling/src/unwired/ledger.jsonl`), writes each verdict through `pnpm unwired judge`, drafts board items grouped by package for deletes, wiring and collected data to show, and leaves only true product calls for the owner.

## Evidence

Filled at landing: what ran and where its output is.

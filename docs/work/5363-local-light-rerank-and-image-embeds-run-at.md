---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
plan: inference-flow
---

# Local-light rerank and image embeds run at the priority of the search they serve

## What

Local-light `scorePairs` and `embedImages` run at background priority, though rerank serves a live search. Rule their priority and carry it through the scheduler as 5327 did for the readiness preload. Source: `reports/lanes/2026-12-12-iw24-inference-wire-p3s.md` draft 3.

## Why

A search waits behind background indexing on the local engine.

## Done when

A scheduler case shows a search rerank admitted ahead of a queued background embed.

## Evidence

Filled at landing: what ran and where its output is.

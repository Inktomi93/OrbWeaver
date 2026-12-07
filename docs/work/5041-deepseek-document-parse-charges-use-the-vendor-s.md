---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: B
scores: 1,2,1,1,1
area: inference
lane: wt/agent-aaa0fe30a7e6431c4
plan: model-facts
---

# DeepSeek document parse charges use the vendor's page count

## What

Replace the byte-based page estimate on the DeepSeek parse charge with the page count the vendor reports, from the usage or billing surface that carries it, and drop the estimated flag when it does.

## Why

The upload reply states no page count, so the charge is an estimate that can differ from the bill.

## Done when

A scripted edge that reports pages records that count with no estimate flag, or the item records that no vendor surface carries it.

## Evidence

Filled at landing: what ran and where its output is.

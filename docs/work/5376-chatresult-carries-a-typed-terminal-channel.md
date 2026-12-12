---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: B
scores: 1,1,1,1,2
area: inference
plan: inference-flow
---

# ChatResult carries a typed terminal channel

## What

Hosted results omit `toolCalls` when there are zero calls, so a missing channel cannot be told apart from an empty one (5303 P3-2 and L1). Give `ChatResult` a typed terminal-channel field and make the pipeline read it. Source: `reports/lanes/2026-12-12-iu26-inference-review-p3s.md` draft 2.

## Why

An absent field read as no channel hides a reply that ended on tools.

## Done when

`ChatResult` states its terminal channel by type, every backend sets it, and the pipeline reads it; a case per backend fails when the field is dropped.

## Evidence

Filled at landing: what ran and where its output is.

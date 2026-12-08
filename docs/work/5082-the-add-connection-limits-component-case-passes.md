---
kind: bug
status: doing
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,0,1,0
area: client
lane: wt/agent-aaa0df120d3777937
---

# The add-connection limits component case passes

## What

`tests/client/features/credentials/components/add-connection-limits.ct.tsx` fails at line 432 on main, even with every 5068 source change reverted.

Likely cause: the case's premise is stale. It asserts `output: "guessed"` for `grok-4.7` on a Custom row. The curated xai row for `grok-4.7` now states `maxTokens`, so the output resolves `reported`. Rebuild the premise on a model whose output cap is truly unstated, or derive it from a fixture model with no stated cap.

## Why

A red component case on main hides a new break in the same dialog.

## Done when

The case passes on main, and the report names the cause.

## Evidence

Filled at landing: what ran and where its output is.

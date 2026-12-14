---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,0,1,1,1
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# Sites collection drops its quadratic scans

## What

From the unwired full read (g1, g2): `elements.find`, `#overloads` sibling filtering, `isPhantomKey`, `isTable` span keys, `scriptGlobalReads` and `declaredBy` span keys in `tooling/src/unwired/graph/sites.ts` scan lists inside per-node loops.

## Why

Quadratic Node work in the collect pass grows with file size and member count.

## Done when

Each scan reads an index built once, rows are unchanged, and the scaling series stays linear.

## Evidence

Filled at landing: what ran and where its output is.

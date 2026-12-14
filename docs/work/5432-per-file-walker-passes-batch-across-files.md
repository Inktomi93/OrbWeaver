---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a3320e80833efcaef
plan: unwired-code
---

# Per-file walker passes batch across files

## What

From the unwired full read (g2, g3): member-links, constraints, the raw-sql prefilter and stores fold, the `Keys.finish` walk and the held per-ask walk memo still run per file or per ask under `tooling/src/unwired/engine/`.

## Why

Per-file rounds scale with the whole tree.

## Done when

Each pass settles a chunk of files per batch or memoizes per ask, rows are unchanged and the request bounds drop.

## Evidence

Filled at landing: what ran and where its output is.

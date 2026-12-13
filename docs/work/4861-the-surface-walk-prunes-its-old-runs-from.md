---
kind: tooling
status: open
updated: 2026-12-13
priority: P2
challenge: D
scores: 1,0,0,1,0
area: tooling
plan: surface-walk
---

# The surface walk prunes its old runs from the state folder

## What

Owner: e2e and snap dump into a state folder outside the repo and never clean up, so it accrues without end (deja:46c4a72e-b143-4127-90fd-269d7193fc55). Measured: `scripts/surface-walk.ts` writes every run under `~/.local/state/orbweaver/surface-walk` and never deletes one; the unwired scanner keeps per-commit runs there too. Lanes also dump hand evidence into that folder because briefs name it as the data folder.

## Why

Disk use grows with every walk, and old runs may hold copies of the owner's real data.

## Done when

The surface walk keeps only its latest few runs and removes older ones at the start of each run; the unwired scanner keeps a bounded number of commits; lane briefs point scratch evidence at the session scratchpad, never the state folder; a case proves the prune.

## Evidence

Filled at landing: what ran and where its output is.

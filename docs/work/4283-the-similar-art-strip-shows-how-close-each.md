---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 0,0,1,2,0
area: discovery
plan: unwired-code
---

# The similar-art strip shows how close each hit is

## What

Show each similar-art hit's `relevance` in the strip on `packages/client/src/features/discovery/surfaces/corpus-dossier-surface.tsx`, as the user-readable closeness.

## Why

The 4176 owner row said to show the similarity; the score it named was deleted by a graph-driven commit, and relevance is the closeness a user can read.

## Done when

The strip shows each hit's closeness, with a red-first CT that reads it.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: client
lane: wt/agent-a475cc31a5b2a225e
plan: unwired-code
---

# Content pane full measure and entity mutation busDriven markers carry a value or leave

## What

Resolve `FullMeasure.full` in `packages/client/src/components/content-pane.tsx` and `FreshnessSource.busDriven` in `packages/client/src/data/create-entity-mutation.ts`: each is a variant marker no code reads; close the variant with a type that needs no unread member, or read the member where the variant is told apart.

## Why

The unwired graph reports both as written and never read after the exclusive-branch rules landed.

## Done when

Neither member is reported by the graph, and typecheck plus the content pane and entity mutation tests pass.

## Evidence

Filled at landing: what ran and where its output is.

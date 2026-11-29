---
kind: bug
status: open
updated: 2026-11-29
priority: P3
challenge: D
area: chat
plan: unwired-code
---

# stableRows narrows its parameter to the identity and anchored flag it reads

## What

Narrow the row parameter of `stableRows` in `packages/server/src/domain/chat/assembly/shape.ts` to what it reads, row identity and `anchored`, instead of restating role and content.

## Why

The owner verdict says role and content are read through the stage row union; the function tests only set membership and `anchored`.

## Done when

The parameter states only what is read, the assembly suites pass, and the graph reports no `stableRows.role` or `stableRows.content` row.

## Evidence

Filled at landing: what ran and where its output is.

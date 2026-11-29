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

Find what `stableRows` in `packages/server/src/domain/chat/assembly/shape.ts` was meant to do with each row's role and content (the stable-prefix decision for injected and squashed stage rows) and wire that read; narrow the parameter only if the evidence shows the stable test needs neither. Owner ruling: wire first.

## Why

The owner verdict says role and content are read through the stage row union; the function tests only set membership and `anchored`.

## Done when

The stable-row decision reads what it is meant to, with a red-first case through the assembly door, or the lane reports evidence that neither member belongs and narrows the type; the graph reports no `stableRows` row.

## Evidence

Filled at landing: what ran and where its output is.

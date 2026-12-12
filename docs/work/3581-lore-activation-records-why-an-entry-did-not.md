---
kind: work
status: open
updated: 2026-12-01
priority: P2
challenge: A
scores: 3,1,2,1,2
area: chat
---

# Lore activation records why an entry did not fire

## What

The drop-reason union in `AssembleTrace.worldInfoDropped` in `packages/contracts/src/chat/assemble.ts` has one member, `budget`. A disabled entry and a key miss are recorded nowhere (`convertWorldInfo` in `packages/server/src/domain/chat/assembly/context.ts`), and the renderer prints only a count. Record a verdict per entry and show it in the prompt view. Copy the shape of `MEMORY_RECALL_VERDICTS` and `memory-recall-detail.tsx`.

## Why

An author whose entry did not fire cannot learn whether it was disabled, unmatched or over budget.

## Done when

Each lore entry carries a typed verdict through assembly to the prompt view. A new verdict fails `tsc` where the union is mapped.

## Evidence

Filled at landing: what ran and where its output is.

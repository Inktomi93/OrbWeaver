---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: buddy
plan: buddy
---

# A familiar backup restores atomically, bounded and without planted consent

## What

Restore writes the hatch, agent backup, drawn sheets and owner rows separately across two databases (`verbs/portability.ts:243-272`); stamps have no upper bound so future-dated reaction lines push out real ones on trim (`serde/buddy/index.ts:79`, `persistence/reactions.ts:47-54`); parts have no size caps; restored facts keep `keptAt` from the file (`verbs/portability.ts:105-109`).

## Why

A crafted or broken backup can leave a half-made familiar, erase lines, or plant permanent facts into every build prompt.

## Done when

A failed restore leaves no familiar, stamps past the restore time are refused, parts carry named size caps, restored facts arrive waiting unless the part matches the familiar by id (D362 amended), each with a case.

## Evidence

Filled at landing: what ran and where its output is.

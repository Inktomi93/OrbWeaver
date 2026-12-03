---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tests
lane: cite-sweep
plan: buddy
---

# Board-number cites live in every tree the citation gate never scanned

## What

The board-cite gate (`tests/tooling/law-rule-citations.test.ts:225`) scans a hardcoded three-root `BUDDY_SURFACE`: server buddy, serde buddy, contracts buddy. Every other tree is exempt by construction, and the unpushed range added ~189 comment lines with a board or issue cite repo-wide — about 41 in `packages/client/src` alone, plus server, workbench, inference and tooling.

The user-facing symptom is a comment that reads `(4442)` where the item file is deleted, so the number answers nothing; the deeper symptom is a gate that names its own blind spot and passes.

## Why

D141 is that a code comment cites a rule id or a named law section, never a board number, because a landed item's file is deleted and the number becomes a dead reference. A gate that guards three roots and not the other ten is how the habit came back in one batch.

## Done when

The gate scans every tracked script (minus vendored) instead of the three-root surface, its positive control proves a cite outside the old roots is refused, and no tracked comment carries a board or issue cite.

## Evidence

Filled at landing: what ran and where its output is.

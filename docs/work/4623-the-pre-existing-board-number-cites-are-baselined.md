---
kind: work
status: doing
updated: 2026-12-03
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tests
lane: cite-burn
plan: buddy
---

# The pre-existing board-number cites are baselined, so the gate cannot yet be absolute

## What

The board-cite gate now scans every tracked script, and the cites that predate this range sit in a checked-in ratchet baseline that can only shrink. The baseline names its own size. Until it is empty, a new cite is refused but an old one is merely recorded, so a reader who trusts 'no board cites in comments' is still wrong about most of the tree.

## Why

A ratchet is a migration record, not a fix. Leaving the debt without an item hides the difference between 'the rule holds' and 'the rule holds for new code', and the next person who widens the scan will find the same pile.

## Done when

Every baselined cite is rewritten to name the work or a tracked record, the baseline file is deleted, and the gate runs with no baseline at all.

## Evidence

Filled at landing: what ran and where its output is.

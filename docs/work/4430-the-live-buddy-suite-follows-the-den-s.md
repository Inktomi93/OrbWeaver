---
kind: bug
status: open
updated: 2026-12-01
priority: P2
challenge: B
scores: 1,0,1,3,1
area: tests
plan: buddy
---

# The live buddy suite follows the Den's list and details panes

## What

The Den's shell redesign moved the waiting change to the list panel and the familiar's name plate to the details pane, and replaced the content's state chip with the capped status line. `tests/e2e/live-buddy.spec.ts` still looks for all three in `main "Den content"`, so three of its five @live cases fail on current main. Point each at its new home: the Review row in the Den list, the capped status line in Changes, and the name heading in the details pane.

## Why

The @live cases are excluded from CI, so a red suite on main goes unnoticed until a live drive.

## Done when

All five live-buddy cases pass on the local engine against current main.

## Evidence

Filled at landing: what ran and where its output is.

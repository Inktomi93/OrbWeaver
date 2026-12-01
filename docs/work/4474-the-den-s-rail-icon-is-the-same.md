---
kind: bug
status: doing
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,1,1,1
area: ui
lane: den-copy-and-rows
plan: buddy
---

# The Den's rail icon is the same glyph as Report a bug

## What

The Den's rail entry and the topbar's bug-report button both draw the same lucide `Bug` (`packages/client/src/features/buddy/lib/den-section.tsx:94`, `packages/client/src/features/app-shell/components/bug-report-button.tsx:257`), visible together, so one glyph means two verbs and a bug for a familiar (frames `main-2128166-…` and `main-2903790-…`). `UI-Architecture-and-Layout.md:314` sends icons to the registry but does not state the converse: two entries may not share one.

## Why

An icon is a promise about what a click does; sharing one between a pet and a bug report is how people file a bug report when they meant to visit their familiar.

## Done when

The Den's rail glyph is its own registry entry, no two rail or topbar controls share a glyph, and the registry check that would have caught this exists or is said to be prose-only.

## Evidence

Filled at landing: what ran and where its output is.

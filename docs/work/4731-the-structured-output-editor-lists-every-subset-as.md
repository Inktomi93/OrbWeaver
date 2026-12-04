---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: C
scores: 1,0,1,1,1
area: client
plan: model-facts
---

# The structured-output editor lists every subset as its own answer instead of a multi-select

## What

The structured-output row in `packages/client/src/features/credentials/lib/connection-capability-fact-model.ts` is a `choice` over every subset of the structured carriers, as comma-joined answers. On desktop the list clamps and hides the larger answers with no scroll cue. Add a `set` kind to `FactEdit` in `packages/client/src/lib/fact-types.ts`, rendered through the existing `FactSelect` on `@orb/ui/select` with `multiple`, and update `tests/client/features/credentials/components/connection-structured-shapes.ct.tsx`. Review: `reports/ux-reviewer/2026-12-04-model-facts-structured-editor.md` F1.

## Why

A set of four members read as a long flat list is hard to scan and hides options; the house already picks several members with a multiple select.

## Done when

The row edits the carrier set through a multiple select, a two-carrier set saves and reads back, and the CT covers phone and desktop widths with no hidden option.

## Evidence

Filled at landing: what ran and where its output is.

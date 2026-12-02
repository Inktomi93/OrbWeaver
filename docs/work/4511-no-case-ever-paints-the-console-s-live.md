---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: tests
lane: den-polish
plan: buddy
---

# No case ever paints the console's live tail

## What

The build's live text and reasoning print under the stored transcript (`packages/client/src/features/buddy/components/den-console.tsx:80-83`, fed by `use-buddy-build-stream.ts`), and the only live-arrival case asserts that the CHANGES view paints no tail (`tests/client/features/buddy/den-stream.ct.tsx:216,347`). Nothing drives frames into the console's tail and reads them.

## Why

The tail is what makes a build feel alive. A regression that drops a frame, duplicates a step, or fails to clear the tail when the entry lands would pass the suite the way the Familiar tab's bars pass theirs.

## Done when

A case drives a live-only stream into the console, asserts the text and the reasoning appear under the stored rows, then asserts they clear when the step's own entry lands and the stored row says the same thing.

## Evidence

Filled at landing: what ran and where its output is.

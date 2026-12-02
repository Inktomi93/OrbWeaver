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

The premise was stale: a live-arrival case for the console already existed by the time this was worked. What it proved was thinner than the item asks — it asserted the CHANGES view paints no tail (`tests/client/features/buddy/den-stream.ct.tsx:216,347`), not that the console paints one.

Strengthened in place: the case now proves the live frames carry the stored reply text, print under the stored rows, and clear to exactly one stored row when the step's own entry lands.

## Why

The tail is what makes a build feel alive. A regression that drops a frame, duplicates a step, or fails to clear the tail when the entry lands would pass the suite the way the Familiar tab's bars pass theirs.

## Done when

A case drives a live-only stream into the console, asserts the text and the reasoning appear under the stored rows, then asserts they clear when the step's own entry lands and the stored row says the same thing.

## Evidence

Filled at landing: what ran and where its output is.

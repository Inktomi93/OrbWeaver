---
kind: work
status: open
updated: 2026-12-10
priority: P3
challenge: C
scores: 1,1,0,1,0
area: client
plan: model-facts
---

# The readout's fallback tag has no state that can raise it

## What

The preset readout prints a fallback cause on an axis line (axisCarriedLines, CANDIDATE_TAG_WORDS.fallback), but its planner call (composePresetTurn in packages/inference/src/plan/compose.ts) asks with no tools, no trailing assistant row and no structured formats. Every conflict row that lets an axis give way needs one of those, so the preview can never choose a fallback and the words are unreachable from it. Decide: preview the preset with the room's tools and tail so the readout says what the turn will do, or drop the tag from the readout.

## Why

A staged CT cannot show a state the product cannot produce, and a hand-built axes prop would be the fixed payload Spine-Testing section 9 bans. Found while staging 5203.

## Done when

The readout either raises a fallback tag from a real preset on a real connection, with a CT asserting it, or the unreachable words and their test are removed in the same change.

## Evidence

Filled at landing: what ran and where its output is.

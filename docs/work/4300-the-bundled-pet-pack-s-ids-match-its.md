---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,0,1,0
area: buddy
lane: tests-polish
plan: buddy
---

# The bundled pet pack's ids match its atlas JSON

## What

Check the `BUDDY_PET_PACKS` creature, variant and animation ids in `@orb/contracts/buddy` against the bundled pack's own atlas files.

## Why

The ids came from the pack's store page and are unverified, so a pose can name an animation the sheet does not have.

## Done when

A test reads each bundled atlas and covers every pose's animation, red when an id names a missing animation.

## Evidence

Filled at landing: what ran and where its output is.

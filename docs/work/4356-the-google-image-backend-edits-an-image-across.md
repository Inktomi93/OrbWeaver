---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: B
area: inference
plan: buddy
---

# The Google image backend edits an image across turns and sets its size

## What

The app's Google image backend sends only `aspectRatio`. Pass `image_size`, take reference images as input parts, and carry a multi-turn edit chain, with each turn's image fed back as the next turn's input, so drawing a familiar can lock a canonical image and edit it into each state.

## Why

The cocoon art needed a hand script for exactly these three things; drawing your own familiar through the hatch pipeline needs them in the product.

## Done when

A Google image request through the imagery door with a reference image and a size returns an edit of that image at that size, and a second turn edits the first turn's result; a scripted-edge test covers both.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: A
area: buddy
plan: buddy
---

# Draw your own familiar runs the hatch pipeline

## What

Bring the owner's hatch skill pipeline into the product for drawing your own familiar: an identity lock, one canonical image the user approves, each animation state drawn as an edit anchored on that image on the user's own image role, then deterministic code that cuts frames, snaps the pixel grid, locks the palette, keys the background to binary alpha and packs the atlas. The pipeline and its lessons live in the owner's instar repo under `skills/hatch/`; port the method, not the Python.

## Why

Today a drawn familiar is one generation with no approval step and no cleanup. The cocoon art proved the method cheap and reliable on Gemini image models: the model draws, code measures.

## Done when

A user approves a canonical image, then gets a validated sheet whose frames share one grid, palette and anchor; a failed state redraws only that state; the result plays in the Den like a pack pet.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: server
lane: local-lane-window
plan: buddy
---

# A local engine that lists only its loaded lane still cannot hatch a connection to another lane

## What

4572 made the hatch read the engine's own `/v1/models` card instead of cached facts, and that read is sound. But llama-swap's card names only the lane that is currently loaded, so a connection to any other lane the engine can serve reads no window, falls back to estimated, and the hatch refuses `connection_window_estimated`.

Measured on the scorecard rerun: the flash-next side's plugin-build case died at the hatch for exactly this, so that scorecard line is not a model measurement at all.

## Why

The point of a local engine is that it serves the lanes it is configured with; the one the user wants is often not the one currently resident. Refusing to hatch on it makes the familiar unusable on precisely the machine that runs it, and the refusal names a window the engine knows but does not advertise until the lane is warm.

## Done when

A connection to a local lane the engine can load is hatchable: either the hatch warms the lane and reads its stated window before deciding, or the engine's configured lanes are read from where it declares them; an engine that truly states nothing still refuses by name. A case serves a card that lists one lane while the connection names another and asserts the hatch is offered.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
plan: model-facts
---

# Logprobs leftovers: a live depth probe suite and a view of a reply's scores

## What

Add a live suite under `tests/inference/live/` that asks each logprob-capable route for its stated depth and fails when a vendor narrows it. Add a debug view of a reply's stored logprobs, composed from @orb/ui, once the deferred UX pass runs.

## Why

Drafts from the logprobs lane: the depths come from a dated probe, and the stored scores have no reader in the app yet.

## Done when

The live suite runs green against the probe keys, and the view shows a reply's tokens with their alternatives.

## Evidence

Filled at landing: what ran and where its output is.

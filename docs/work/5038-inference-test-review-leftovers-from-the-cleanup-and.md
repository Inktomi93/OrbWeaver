---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tests
lane: wt/agent-ac85420d12224004a
plan: model-facts
---

# Inference test review leftovers from the cleanup and wire passes

## What

Fix the review findings filed from the cleanup and small-wire passes:

- Add a case for the corrected `knobRides` answer on an options carriage with an envelope and `logitBias`.
- Drop `presetAxesOf` from `docs/law/inference-door-exports-detail.md`.
- Export the `ProviderDefFlatInput` test alias once from `tests/support/iso/provider-rows.ts`.
- Remove the deleted `evidence.tier` writer from `tests/inference/capability/explain.test.ts`.
- Correct the upstream count in the cross-route fixtures comment.
- Import the curated realtime cite in `openai-list.int.test.ts`.
- Type away or cover the two unreached `mediaPart` throws in `openai-compat/body.ts`.

## Why

The train review found these after the passes merged. Each is a copied literal, a stale line, or an unproved branch.

## Done when

Each finding is fixed, and the `mediaPart` mutants are killed or the throws are gone.

## Evidence

Filled at landing: what ran and where its output is.

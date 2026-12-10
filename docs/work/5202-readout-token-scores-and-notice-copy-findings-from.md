---
kind: work
status: open
updated: 2026-12-10
priority: P3
challenge: D
scores: 1,0,0,1,0
area: client
plan: model-facts
---

# Readout, token scores and notice copy findings from the wrap-up review

## What

Fix the copy findings in `reports/ux-reviewer/2026-12-09-inference-wrapup-surfaces.md`: 'encoder' as a third name for the embedding model in the rebuild confirm; 'your token budget' when it is the model default; past-tense, unstyled warnings in the preview; the Top-P conflict that never names the other setting; token scores repeating the chosen token, opening at the reply's end, printing negative zero and carrying three names; the grouped title ending 'for another'; and the Token logprobs number field's controlled-to-uncontrolled console error.

## Why

The UX review found them on the preset readout, the rebuild confirm and the token-scores section; the console error is the bug class 5153 fixed elsewhere.

## Done when

Each finding is fixed, one name is used per concept, and the Token logprobs field mounts with no console error in its CT.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: doing
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
lane: capability-shapes
plan: model-facts
---

# One bit says the whole input-modality set is estimated

## What

`packages/contracts/src/inference/capability/generation.ts:452-453` carries `modalitiesEstimated` as a single boolean. A model whose image input was discovered but whose audio input was guessed has one flag for both, so a surface cannot say which member is a guess.

## Why

The evidence ladder is per-field everywhere else. One bit for a whole set is the same class of lie as a fabricated output cap: a guessed member reads as stated because another member was.

## Done when

Estimation is attributable per input modality (a set of estimated members, or the same stated-set shape the sampler axis uses), and a case pins a model with one discovered and one guessed modality.

## Evidence

Filled at landing: what ran and where its output is.

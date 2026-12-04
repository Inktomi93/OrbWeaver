---
kind: work
status: doing
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,2,2,2,1
area: inference
lane: leaf-shapes
plan: model-facts
---

# The sampler vocabulary is 33 spellings against 8 stated knobs, and nothing says what the other 25 do

## What

`DEFAULT_SAMPLER_KEYS` is a `Record<SamplerKnob, string>` over a 33-member union (`packages/contracts/src/inference/features.ts:25,297`), while the capability's `generation.sampling` states eight knobs with ranges. Twenty-five spellings — `topA`, `typicalP`, `xtcProbability`, `dryMultiplier`, `mirostatMode`, `dynatempRange`, `smoothingFactor`, `adaptiveTarget`, `minKeep`, `banEos`, `logitBias` and the rest — have a wire name and no upper-level statement, so whether a preset may set them, what range a route honours, and what happens when it refuses are all unstated.

## Why

The axis rule is one upper-level API per axis with the provider shifting the spelling underneath. A vocabulary of 33 whose upper half is silent means a knob is settable somewhere without a range to validate it, and a route that ignores it cannot say so. This is a leaf-set question, so it lands before the record maps the leaves.

## Done when

Every member of `SamplerKnob` is accounted for as one of: a stated range in `generation.sampling`, an entry the envelope carries with the reason it is not a range, or a knob no route may be sent and a named refusal. A preset cannot reach a knob the resolved capability does not state, and a case pins one of each kind.

## Evidence

Filled at landing: what ran and where its output is.

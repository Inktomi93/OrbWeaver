---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,2,1,2,1
area: inference
plan: model-facts
---

# The openai-compat images path drops the aspect ratio and seed it was given

## What

`packages/inference/src/backends/openai-compat/images.ts` sends `aspectRatio` and `seed` as `undefined` on the compatible images path, so a user's requested ratio and seed are silently ignored while the capability declares them and the preset offers them.

## Why

The user asked for a shape and got a different picture, with nothing to say the request was altered. A field the form offers must reach the wire or the form must not offer it.

## Done when

The path forwards both values in the spelling the route accepts (or the capability states the route takes neither and the form hides them), and a case inspects the request body for the ratio and seed a preset sets.

## Evidence

Filled at landing: what ran and where its output is.

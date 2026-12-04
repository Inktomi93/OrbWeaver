---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,2,2,1,1
area: inference
plan: model-facts
---

# Image generation has no upper-level shape or planner: its parameters and its replies belong to the backend

## What

The image axis has five leaves in the chat generation block (`generation.ts:432-439`) and a wire choice in `features.images`, and neither acts like an axis: there is no capability for the parameters a route can honour beyond those leaves, no planner, and `packages/inference/src/backends/openai-compat/images.ts` both spells the request and parses the reply with schemas of its own (`imageResponseSchema`, `imageTokenDetailFieldsSchema`). 4663 covers one symptom — an aspect ratio and seed arriving as `undefined`. This one is the shape: the leaves move out of the chat block into their own, the backend stops spelling and parsing, and a refused parameter is named.

## Why

The package's rule is one upper-level API per axis, with the provider shifting the spelling underneath it. Images are the axis where the spelling is still the API: a parameter the form offers has no capability to say whether a route honours it, no planner to refuse it by name, and no normaliser to read it back. That is the same defect the chat axes spent this plan deleting, in the one place nobody boarded.

## Done when

The image axis has its own capability shape — size or aspect, count, seed, edit — moved out of the chat generation block, with the stored conversion that move needs; a planner returns the one request a route can carry or the named reasons it cannot; a reply normaliser is shared across wires; backends spell and parse nothing of their own; and cases prove a refused parameter is named and that an honoured aspect and seed reach the wire.

## Evidence

Filled at landing: what ran and where its output is.

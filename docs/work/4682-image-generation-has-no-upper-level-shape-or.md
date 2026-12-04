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

Every other axis has a capability shape and, increasingly, a planner. `generateImage` has neither. `features.images` names a wire choice (`chat-modalities` or an images api), the request's own parameters travel inside the task role's shape, and `packages/inference/src/backends/openai-compat/images.ts` both spells the request and parses the reply with schemas of its own (`imageResponseSchema`, `imageTokenDetailFieldsSchema`). 4663 covers one symptom — an aspect ratio and seed arriving as `undefined` — not the missing shape.

## Why

The package's rule is one upper-level API per axis, with the provider shifting the spelling underneath it. Images are the axis where the spelling is still the API: a parameter the form offers has no capability to say whether a route honours it, no planner to refuse it by name, and no normaliser to read it back. That is the same defect the chat axes spent this plan deleting, in the one place nobody boarded.

## Done when

The image axis has a capability shape for the parameters a route can honour (size or aspect, count, seed, edit), a planner that returns the one request a route can carry or the named reasons it cannot, a reply normaliser shared across wires, backends that spell nothing of their own, and cases proving a refused parameter is named and that an honoured aspect and seed reach the wire.

## Evidence

Filled at landing: what ran and where its output is.

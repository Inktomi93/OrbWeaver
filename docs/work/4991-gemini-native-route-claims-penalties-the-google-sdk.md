---
kind: bug
status: open
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Gemini native route claims penalties the Google SDK drops for some models

## What

Make the Google native route's sampler carriage state what `@ai-sdk/google` actually sends per Gemini model: where the SDK drops frequency and presence penalties for a model, the route carries no penalties for it, so route choice keeps a turn that states them on a route that sends them, or the drop is warned.

## Why

The native route claims to carry both penalties while the SDK drops them for Gemini models its table marks unsupported, so a stated penalty is lost with no warning. Found by the route-choice lane while fixing the same class on Responses and Messages.

## Done when

A turn stating a penalty on such a Gemini model either reaches the wire with it or raises `sampling_knob_dropped`; a case through `runChatTurn` on the shipped Google row goes red on the current carriage.

## Evidence

Filled at landing: what ran and where its output is.

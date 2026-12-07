---
kind: bug
status: doing
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-aab4fc8d904a1dbab
plan: model-facts
---

# A URL-held text file part reaches the wire with a usable media type

## What

Give a text file part held by a non-data URL its real media type in `mediaPart`, or carry it as text the way a data-URL text part is, so the SDK accepts it.

## Why

`mediaPart` of a non-data URL gives the bare media type `file`, which the SDK refuses, so a URL-held text attachment cannot reach the model; found by the planner tail pass.

## Done when

A turn with a URL-held text file part sends it as the route takes it, pinned through `runChatTurn`, red on the current code.

## Evidence

Filled at landing: what ran and where its output is.

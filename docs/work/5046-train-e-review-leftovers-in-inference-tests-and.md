---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
lane: wt/agent-aaa0fe30a7e6431c4
plan: model-facts
---

# Train E review leftovers in inference tests and headers

## What

Fix the train E P3s outside DeepSeek:

- Import the production strings and timer values the new catalog-timeout, session persist-failure and body-shaping tests copy.
- Correct the `responses.ts` header on cache markers and the `image-refusal.ts` header on what crosses the wire.
- Drive a real image-planner refusal through `chat.generateImage` to the error detail.
- Key the preset readout warnings by code, not message text.

## Why

The review found copied literals, two stale headers, a toast proved only against a stubbed procedure, and warning keys that collide on duplicate text.

## Done when

Each finding is fixed, and the image refusal case runs the real verb.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: doing
updated: 2026-12-04
priority: P2
challenge: B
scores: 1,1,2,2,1
area: inference
lane: wire-silence
plan: model-facts
---

# The 4691 frame tables are installed only for the text reasoning-stream spelling

## What

Lane B's own report: `backends/openai-compat/model.ts:267,283` installs the responses frame table only when a route states `responsesReasoningStream: "text"`. The built-in rows carry that spelling, so they are covered; an admin row that states another spelling, or none, still gets the SDK's catch-all and still drops an unmodelled frame in silence. The fix that deleted this defect left a condition that reintroduces it for every row the lane did not happen to test.

## Why

This is decision 18 one layer up: the table exists, and whether it is *installed* is the thing that decides. A route that can carry a frame the table knows about, and does not, is the exact shape the plan exists to delete.

## Done when

The table is installed for every route whose api is `responses`, and the per-spelling difference lives in the table's content rather than in whether the seam is wired; a case drives an admin row with a non-text spelling and an unmodelled frame and asserts a named refusal rather than a skipped frame.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
plan: model-facts
---

# Embedding fixes from the wave review: the image item editor row and the event-name copy

## What

Give the `imageItem` embedding leaf an edit row, so a custom server that picks the `embedding-items` image route can state its item form instead of having every image embed refused. Make `post-compose.int.test.ts` import the `embeddings.generationRederived` event name instead of copying it. Check the 4959 review's untested suspicion: a chat's document search can come back empty once when the generation's fingerprint is rewritten between the space read and the scan (`space.ts`, `documents.ts`, `nearest.ts`). Prove or refute it with a case, and fix it if real. Add a case for a Gemini library stored under a price the user declared, from the fingerprint main's code stored before the narrowing.

## Why

Review of the NanoGPT and harness lanes: a custom endpoint can choose a route it can never complete, and a test copies a production string.

## Done when

A custom connection can set the item form and embed an image, and the test reads the event name from its owner. The rewrite-race case either fails on the old code and passes after a fix, or passes and is kept as a guard. The declared-price Gemini library is accepted without a re-index.

## Evidence

Filled at landing: what ran and where its output is.

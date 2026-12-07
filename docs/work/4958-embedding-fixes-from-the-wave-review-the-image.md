---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
plan: model-facts
---

# Embedding fixes from the wave review: the image item editor row and the event-name copy

## What

Give the `imageItem` embedding leaf an edit row, so a custom server that picks the `embedding-items` image route can state its item form instead of having every image embed refused. Make `post-compose.int.test.ts` import the `embeddings.generationRederived` event name instead of copying it.

## Why

Review of the NanoGPT and harness lanes: a custom endpoint can choose a route it can never complete, and a test copies a production string.

## Done when

A custom connection can set the item form and embed an image, and the test reads the event name from its owner.

## Evidence

Filled at landing: what ran and where its output is.

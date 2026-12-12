---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# A first local-light model load takes query priority

## What

The readiness preload of an unloaded local-light model runs as a background call on the shared lane, so the first image or text query for that model waits behind every queued indexing batch. The preload a query triggers takes query priority. Source: `reports/lanes/2026-12-11-ip12-inference-p2s.md` draft 3.

## Why

The image-query priority fix only holds once the model is loaded; the first query after a cold start still waits behind indexing.

## Done when

A query's preload runs at query priority; a queue-order case with indexing batches queued shows the query's load and call run first.

## Evidence

Filled at landing: what ran and where its output is.

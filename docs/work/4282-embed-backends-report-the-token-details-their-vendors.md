---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 2,2,1,1,0
area: embeddings
plan: unwired-code
---

# Embed backends report the token details their vendors return

## What

Fill `tokenDetails` from the embed, image-embed and rerank backends in `packages/inference/src/backends` where the vendor's published response reports a token split, so the stored column and the Models tab call row show it.

## Why

Every backend writes null today, so the new token-split view never shows a value.

## Done when

Each backend whose vendor reference reports a token split fills it, cited from that reference, with a corpus-response test; the others stay null by a recorded reason.

## Evidence

Filled at landing: what ran and where its output is.

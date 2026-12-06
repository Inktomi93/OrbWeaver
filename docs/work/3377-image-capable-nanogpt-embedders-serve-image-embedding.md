---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: A
scores: 2,3,2,3,1
area: inference
plan: model-facts
---

# Image-capable NanoGPT embedders serve image embedding

## What

NanoGPT's embedding list states `input_modalities` with image on some models (Cohere Embed 5, Nemotron Embed), but the docs give no wire form for an image item on /api/v1/embeddings, so the row does not serve `imageEmbed`.

## Why

Avatar and image search need an image embedder; a NanoGPT-only user has none.

## Done when

An image embed connection on `cohere/embed-5-fast` or `nvidia/Nemotron-3.5-Embed-1B-BF16` embeds an image through the NanoGPT row, using the per-model item form the live probe recorded in `docs/law/nanogpt-api-surface.md` (embeddings, Probe rows). Cohere takes `{"content": [image_url part]}` with `input_type: "image"`. Nemotron takes a bare part array with `input_type: "document"`, one image per item. Each model is pinned by a case. Sequence after 4926, which edits the same file `packages/inference/src/backends/openai-compat/embed.ts`.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,0
area: inference
plan: model-facts
---

# Image identity and MLX tool-choice leftovers from the tail review

## What

From the tail review: on the `vllm-messages` image route the `imageItem` form is never sent (`image-embed.ts`), yet changing it moves the image library's identity (`embedding.ts`), so a vLLM connection re-indexes with no vector change; scope `imageItem`'s space role to the `embedding-items` route. LM Studio MLX states `named: true`, and a test now pins MLX sending a named forced choice, though the fact's cite lists no named form and the same file says MLX forces none; probe it live and correct the fact and the test.

## Why

A re-index with no vector change wastes the owner's compute, and an unmeasured fact pinned by a test locks in a guess.

## Done when

An imageItem change on vllm-messages leaves the identity, one on embedding-items moves it, and the MLX named fact matches a live probe, each with a case.

## Evidence

Filled at landing: what ran and where its output is.

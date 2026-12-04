---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# OpenRouter's advertised tier writes the old flat image-edit leaf, so image editing reads unsupported

## What

`packages/inference/src/capability/sources/advertised/openrouter.ts` spreads `imageEdit: true` into the generation patch; the leaf now lives at `image.edit`. The same line was copied into `packages/inference-next`. Fix both. Review: `reports/code-reviewer/2026-12-04-model-facts-shapes.md` F2.

## Why

The patch schema strips the unknown key, so every uncurated OpenRouter image-in, image-out model resolves `image.edit` false and `editImage` throws.

## Done when

An advertised-tier case for an OpenRouter image-in, image-out model resolves `image.edit` true in both packages and goes red with the old spelling.

## Evidence

Filled at landing: what ran and where its output is.

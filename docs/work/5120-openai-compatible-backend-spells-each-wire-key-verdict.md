---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,0,0
area: inference
plan: model-facts
---

# OpenAI-compatible backend spells each wire key, verdict and shared shape once

## What

- `packages/inference/src/backends/openai-compat/raw-tap.ts:90` and `responses-dialect.ts:95` `READ_PREFIX`: add a read verdict beside `DroppedVerdict` and `RefusedVerdict` in `packages/inference/src/contract/wire-vocabulary.ts` and import it.
- `packages/inference/src/backends/openai-compat/raw-tap.ts:50-51` `OUTPUT_ITEM_FRAMES`, `OUTPUT_ITEM_DONE`: take the frame names from the dialect's frame table (`responses-dialect.ts:75-76`).
- `packages/inference/src/backends/openai-compat/ollama-native.ts:25`, `body.ts:55-61`, `image-embed.ts:33`, `rerank.ts:43`: move the chat body keys and content-part types (`max_tokens`, `max_completion_tokens`, `image_url`) into one exported table and one `ContentPart` type, and import them at every writer and reader.
- `packages/inference/src/backends/openai-compat/embed.ts:51`, `usage.ts:27`, `packages/inference/src/plan/media.ts:450` `reportedCount`: one schema.
- `packages/inference/src/backends/openai-compat/model.ts:156,199,281`: one helper for the user-body merge before `shapeOutboundBody`; `:218,315` use `chatBaseOf`.
- `packages/inference/src/backends/openai-compat/body.ts:361` `ownedBodyKeysOf`: import `userOwnedBodyKeys` at both callers instead.
- `packages/inference/src/backends/openai-compat/body.ts:354,369`: type the body parameters `Readonly<Record<string, unknown>>`.
- `packages/inference/src/backends/openai-compat/images.ts:30`, `router-frames.ts:46`, `packages/inference/src/plan/media.ts:573`, `packages/inference/src/backends/wire/anth-image-block.ts:31`: one PNG media-type constant.
- `packages/inference/src/backends/openai-compat/ollama-native.ts:222` `toOllamaChat`: make `think`, `userOwned`, `keepAlive`, `numBatch` and `warnings` required.

## Why

A body key the writer and the Ollama reader spell separately, or a verdict prefix two files declare, can change in one place and keep compiling; optional `userOwned` and `warnings` let a caller skip the custom-body rule and drop warnings.

## Done when

`rg` finds one declaration of each listed key, prefix, schema and media type; `toOllamaChat` called without `userOwned` fails tsc.

## Evidence

Filled at landing: what ran and where its output is.

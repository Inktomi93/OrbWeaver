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

# Language-model, Google and Anthropic backends read keys through their vocabulary tables

## What

- `packages/inference/src/backends/language-model/stream.ts:63-64` `SIGNATURE_KEY`, `REDACTED_DATA_KEY`: read `PART_PROVENANCE_KEY.signature` and `.redactedData` (`contract/wire-vocabulary.ts:17-18`).
- `packages/inference/src/backends/google/images.ts:47`: add `imageConfig` to `GOOGLE_OPTION_KEY` (`google/options.ts:16`) and read through it.
- `packages/inference/src/backends/language-model/prompt.ts:188,204,292,311` `key: string`: type the key by the `PROVIDER_OPTIONS_KEY` values.
- `packages/inference/src/backends/google/embed.ts:21` `embeddingResponseUsageSchema`: fold into `google/usage.ts:74` as one embed-reply schema.
- `packages/inference/src/backends/language-model/stream.ts:246` `applyReasoningPart`: type the part as the three reasoning members and remove the unreachable return at `:252`.
- `packages/inference/src/backends/anthropic-messages/model.ts:41` `supportsToolInputExamples`: read `features.toolInputExamples` at the one caller (`packages/server/src/domain/rpg/tools/rounds/prompts.ts:176`) and remove the export at `packages/inference/src/index.ts:37`.

## Why

Keys and reply shapes that have a table are respelled or read from an untyped bag, so a rename compiles and reads `undefined`; one branch is unreachable; one wire-free fact is exported from a wire factory.

## Done when

`rg` finds no `"signature"`, `"redactedData"` or `"imageConfig"` literal in those files; `prompt.ts` refuses a non-namespace key at tsc; `stream.ts` has no `part.type !== "reasoning-delta"` test.

## Evidence

Filled at landing: what ran and where its output is.

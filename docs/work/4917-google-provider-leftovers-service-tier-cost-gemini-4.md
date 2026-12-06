---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: B
scores: 2,1,1,1,2
area: inference
plan: model-facts
---

# Google provider leftovers: service tier cost, Gemini 4 cache and output cap, embed cost, attachments and links

## What

(a) Read `usageMetadata.serviceTier` and price Flex at half, or warn when `extras` carries `serviceTier`; the field passes through `mergeUserBody` (`packages/inference/src/backends/google/model.ts:100`) and `usage.ts:9-21` does not read it. (b) Mark implicit caching on for `gemini-4-*` (`packages/inference/src/capability/sources/curated/google.ts:37-49`). (c) State Carbon's output cap as 65536 over the list's 32768. (d) Record `gemini-embedding-001` embed cost from the input text, since its reply carries no usage, and read `promptTokenDetails` for `gemini-embedding-2` (`packages/inference/src/backends/google/embed.ts:110-122`). (e) Add `audio` and `file` to the native Gemini input row (`curated/google.ts:56`); chat attachments are sent by the work in `docs/work/4114-chat-messages-can-carry-audio-and-file-attachments.md`. Usage maps an inline PDF's tokens under `IMAGE`, so the `DOCUMENT` mapping at `backends/google/usage.ts:70` does not fire for it. (f) Refresh the `ai.google.dev` cites.

## Why

(a) Live, `serviceTier: "flex"` served on Flex and reported it, so the recorded cost is double the charge. (b) Hydrogen read 14,721 of 16,770 prompt tokens on the second call, yet `plan/cache.ts:152` reports the cache unknown. (c) Carbon took `maxOutputTokens: 65536` with 200. (d) The reply has no `usageMetadata`, so `observeGoogleBatch` records no cost. (e) Inline PDF and WAV answer 200 on `gemini-3.1-flash-lite` and `gemini-4-hydrogen`, and the PDF content read back. (f) The old host redirects to `aistudio.google.com` (`docs/law/google-gemini-api-surface.md`).

## Done when

Each lettered point is fixed or closed with a cited reason, and the Flex turn records half the Standard cost.

## Evidence

Filled at landing: what ran and where its output is.

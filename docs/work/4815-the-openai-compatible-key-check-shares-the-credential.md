---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# The openai-compatible key check shares the credential probe with the list probes

## What

4797 folded the list probes onto `judgesTheKey` and `credentialHealthOfList` in `packages/inference/src/backends/wire/model-listing.ts`. The openai-compatible key check in `packages/server/src/domain/connection/verbs/diagnostics.ts` shares `judgesTheKey` but builds its own verdict, because it also returns `unchecked` and the HTTP status. Fold it onto the same probe, with the extra fields carried by the probe's result. Source: `reports/lanes/2026-12-05-inference-sdk-binding-and-twins.md`.

## Why

Three probes judging one key three ways is the twin shape 4797 removed; a fix to one verdict can miss the third.

## Done when

One probe judges a key for every caller; the key check keeps its `unchecked` and status fields; the connection and inference tests pass.

## Evidence

Filled at landing: what ran and where its output is.

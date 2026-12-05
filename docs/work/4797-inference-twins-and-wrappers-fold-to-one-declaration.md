---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# Inference twins and wrappers fold to one declaration each

## What

From the alias audit report, kinds 3 and 5: `clampRange` twice, `AnyAttempt` twice, `RefusalEvent` in three files, `CacheWriteReceipt` twice, the llama.cpp `/props` schema twice (`catalog/detect.ts`, `catalog/endpoint.ts`, which disagree on `chat_template_caps`), the two credential probes that judge auth by message regex, local `isRecord` and `isJsonObject` copies of the kit's `isPlainObject` (two of which admit arrays), `localLightEmbedSpaceTag` forwarding to `embedSpaceOf`, and `isValueAttempt` restating `hasValue`. Lands after 4785's record-guard rows.

## Why

One home per concept; the props readers already disagree and the probes read prose, which the plan bans.

## Done when

One declaration each; the props schema is one reader with a case on a router-mode and a single-model body; each probe takes its revoked verdict from `ProviderError.kind`, with a case per backend; the array-admitting guards are folded or named on purpose.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: blocked
updated: 2026-12-05
priority: P2
challenge: A
scores: 2,1,2,2,2
area: inference
blocked: on 4685
plan: model-facts
---

# The chat prompt model is a parallel copy of the SDK's, converted at every wire

## What

`packages/inference/src/contract/chat.ts` declares its own prompt model (`ChatHistoryMessage`, `ChatContentPart`, `ToolChoice`, `WireTool`, `ToolCallPart`, `ReasoningContentPart`, `ContextUsage`) beside the `LanguageModelV4*` types `@ai-sdk/provider` already exports, and each wire converts one to the other. Adopt the SDK types as the prompt model, keeping only the per-participant name, tool provenance and agent seed blocks as extensions of them. The server builds this history in `domain/chat/substrate/wire-history.ts`, `chat/engine/pipeline.ts`, `buddy/substrate/context.ts` and the other builders, so they move in the same change. Deferred from the model-facts port by `docs/law/inference-model-facts-detail.md`.

## Why

Every conversion site is another place a field can drop with no witness, the defect the model-facts plan exists to delete; it waits for the swap because changing a door type mid-build reaches server files or needs a shim.

## Done when

No prompt-model type in `contract/chat.ts` restates an SDK type, the wires pass the SDK prompt through without a conversion, the server builders produce the SDK shape, and the chat and buddy suites pass.

## Evidence

Filled at landing: what ran and where its output is.

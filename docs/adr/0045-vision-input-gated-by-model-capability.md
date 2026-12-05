---
kind: adr
status: active
updated: 2026-09-23
---

# Vision input is gated by model capability

## Context

Not recorded in the ledger row.

## Decision

Image INPUT to vision models (distinct from D44 display): `ModelCapability.input.vision` is the gate, synthesized per (model, backend). The prompt model is the AI SDK's own: a history row is a `LanguageModelV4Message` from `@ai-sdk/provider`, and its content is the SDK's part array, a text-only turn being one text part — no `if(hasImage)` branch. An image is a `file` part whose media type names it. `ChatHistoryMessage` in `packages/inference/src/contract/chat.ts` is that message plus the row facts no converter models (the participant `name`, `wireMeta`, `toolExchange`); transport provenance rides the part's `providerOptions`, written only by that file's part constructors. The server builds the SDK shape and every wire sends it as built. One uploaded asset serves both the render block and the send part. Unsupported-model image drops happen in the DOMAIN with a `warning` event (per D51, superseding the original at-the-runner wording).

- Hosted rerank via `@openrouter/sdk` `client.rerank` is WIRED (text-only; image-only query = typed invalid). Local vLLM/ONNX cross-encoder stays the default keyless path.

## Consequences

Not recorded in the ledger row.

## Alternatives rejected

Not recorded in the ledger row.

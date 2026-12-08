---
kind: work
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
plan: model-facts
---

# Inference contract fields carry their vocabulary or brand

## What

- `packages/inference/src/backends/anthropic-messages/contract.ts`, `packages/inference/src/backends/google/contract.ts`, `packages/inference/src/backends/openai-compat/contract.ts`, `packages/inference/src/backends/language-model/contract.ts`, `contract/http.ts:94` `api: string`: type it from vocabularies that already exist. Use `ChatApi` for chat calls. For the task calls (`EMBED_API`, `IMAGE_EMBED_API`, `RERANK_API`, `INSPECT_API`, and the bare `"generateImage"` and `"embed"` in `backends/openai-compat/images.ts`, `backends/google/images.ts`, `backends/google/embed.ts`), derive the label from `Task` and `TASK_METHOD`. Do not mint a second free list of api labels.
- `packages/inference/src/contract/chat.ts:793` `ChatResult.terminalReason` and `packages/inference/src/contract/errors.ts:77,116` `terminalReason`: type them `AgentSdkTerminalReason`.
- `packages/inference/src/plan/role-floor.ts:64` `JOINABLE_PARTS`: type the set by the history part-type union.
- `packages/inference/src/plan/request.ts:46` `mintTurnId` and `packages/inference/src/contract/resolve.ts:75` `turnId`: brand the id, mint it through the injected `IdSource`, and replace the comment "a log correlation id only", because `backends/http/capture-scope.ts` keys a capture's turn budget on it.
- `packages/inference/src/roles/catalog-warms.ts:184` `probeUnprobedModel` and `packages/inference/src/resolve/reader-facts.ts:47` `routerRowOf` `model: string`: take `ModelId`.
- `packages/inference/src/plan/sampling.ts:153` `samplerKeysOf`: return a non-empty tuple type, and drop the unreachable `sentAs = knob` default in `packages/inference/src/plan/preset-carriage.ts:29`.

## Why

Type laws 3 and 4 make a closed set a tuple-backed union and give an id with meaning a brand. Each field here takes a closed set or a branded id as a bare string, so a wrong value compiles. A test also cannot seed the turn id, which a capture budget reads.

## Done when

Each listed field or parameter has its union or brand. The turn id is minted through `IdSource`. `preset-carriage.ts` has no fallback key.

## Evidence

Filled at landing: what ran and where its output is.

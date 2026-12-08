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

# Shared HTTP and dispatch seams take typed inputs and record absent values as absent

## What

- `packages/inference/src/backends/http/abort-wait.ts:7` `abortableWait`: make `message` required; add the local-light aborted words to `packages/inference/src/backends/local-light/local-light-copy.ts` and pass them at `local-light/tasks.ts:104,154,274` and `local-light/model-cache.ts:122`.
- `packages/inference/src/backends/http/retry.ts:74` `abandonReason`: return a tuple-backed union.
- `packages/inference/src/backends/dispatch.ts:46` `runTask`: type `task` as `Task`; give `requireBackend` (`:17`) a typed task-or-method parameter.
- `packages/inference/src/backends/http/response-cache.ts:79` `cachePolicyContextOf`: drop `wire` and `dialect` from the `Pick`.
- `packages/inference/src/backends/http/turn-span.ts:41-43`: omit `finishReason`, `stopReason` and `toolCalls` when absent, as `systemFingerprint` is at `:45-46`.

## Why

The shared door carries one backend's words, span names come from a free string, a context type asks for fields nothing reads, and a span attribute invents `unknown` and an empty string for a value that is absent.

## Done when

`abort-wait.ts` holds no local-light text; `runTask` refuses a non-`Task` at tsc; a turn with a null finish reason emits a finish event with no `finishReason` attribute.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: doing
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,0,1,1,1
area: inference
lane: wt/agent-a9e90036380ed116e
plan: model-facts
---

# Wave three leftovers: bare provider and body-key literals in inference tests and the Ollama native drop list

## What

- Add the provider-id constants that `structured-tool-one-call` spells bare (`custom-openai`, `openai`) in `packages/contracts/src/inference/provider-id.ts`, and make the test import them.
- Give `parallel_tool_calls` a home that `backends/ollama-native.ts` and `openai-compat/chat-shapes.ts` can both import without a cycle, such as `CHAT_BODY_KEY`.
- Give the client's `LITEROUTER_PROVIDER_ID` in `packages/client/src/features/credentials/lib/credentials-names.ts` a light shared home.
- The openai-compat backend's own `INSPECT_API` constant restates `WIRE_INSPECT_API["openai-compat"]` (`packages/contracts/src/inference/wires.ts`). Make the backend read the table.

## Why

These are the last bare provider ids and body keys left in inference after wave three, and each one compiles silently when a name changes.

## Done when

Renaming any of these constants fails `tsc` at every site, and an `rg` sweep finds no bare provider-id literal outside the constants and the frozen `legacy-features.ts`.

## Evidence

Filled at landing: what ran and where its output is.

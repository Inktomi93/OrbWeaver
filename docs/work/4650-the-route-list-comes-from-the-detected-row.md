---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,2,2,2
area: inference
lane: inference-resolution
plan: model-facts
---

# The route list comes from the detected row while the comment says identity stays registered

## What

`resolve-task.ts:473` calls `resolveApi(behaved, …)` and `:626` calls `connectionTasks(behaved, …)` — the detected row — so a custom provider that declares `responses` and sets `features.detectServer` is re-validated against the detected built-in row's routes once detection identifies vLLM, LM Studio, llama.cpp or Ollama, and the connection is refused (`coherence.ts:13,21-26`). The comment at `:621-622` says facts go through the behaved row and identity stays the registered row's. The route list also arrives through `behave-as.ts:73-77`, which returns the detected row carrying its own `apis` and `serves`; the write path checks against the registered row (`connection-patch.ts:45-49`).

## Why

A user can save a connection the product then refuses on its next resolve, for a reason that has nothing to do with their server. Detection exists to learn facts, not to overrule what the row says it serves.

## Done when

The route list is read from the registered row on resolve (or detection narrows it at write with a named refusal the user sees), the comment and the code agree, and a case covers a custom row declaring `responses` whose server is detected as a built-in that lists only chat-completions.

## Evidence

Filled at landing: what ran and where its output is.

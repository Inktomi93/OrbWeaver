---
kind: bug
status: open
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,2,2,2
area: inference
plan: model-facts
---

# The route list comes from the detected row while the comment says identity stays registered

## What

`packages/inference/src/resolve/resolve-task.ts:473` calls `resolveApi(behaved, …)` — the detected row — so a custom provider that declares `responses` and sets `features.detectServer` is re-validated against the detected built-in row's apis once detection identifies vLLM, LM Studio, llama.cpp or Ollama, and the connection is refused (`coherence.ts:13,21-26`). The comment ten lines up (`:621-622`) says facts go through the behaved row and identity stays the registered row's; the route list is being decided as a fact. The write path checks `apis` against the registered row (`connection-patch.ts:45-49`), the resolve path against a different one.

## Why

A user can save a connection the product then refuses on its next resolve, for a reason that has nothing to do with their server. Detection exists to learn facts, not to overrule what the row says it serves.

## Done when

The route list is read from the registered row on resolve (or detection narrows it at write with a named refusal the user sees), the comment and the code agree, and a case covers a custom row declaring `responses` whose server is detected as a built-in that lists only chat-completions.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: doing
updated: 2026-12-04
priority: P2
challenge: B
scores: 1,2,2,2,1
area: inference
lane: wire-silence
plan: model-facts
---

# A stream frame no wire models is dropped in silence on every route but one

## What

`@ai-sdk/openai`'s stream union is not exhaustive over what vendors send: DeepSeek streams `response.reasoning_text.delta/done`, content-index-addressed, which the SDK's catch-all converts to `unknown_chunk` and ignores — the reasoning text vanishes with no error and no deltas. `backends/openai-compat/responses-dialect.ts` handles that one spelling and its header records the trap, but nothing general stops the next unmodelled frame: on any other route a new vendor event is dropped in silence. The same shape exists one level up, where the tool-input triple guard (`backends/v4/stream.ts:314-328`) exists because deltas can arrive without ever reaching a `tool-call`.

## Why

A frame that disappears is indistinguishable from a model that said nothing, which is the worst failure a streaming path has: the user sees silence and the ledger records a short turn. No test that asserts what arrived can find it.

## Done when

A wire that receives a frame it cannot model either maps it or fails naming the frame and the route, never drops it; the stream fold refuses a frame whose channel it recognises but whose terminal it never sees; and a case per wire feeds one unmodelled frame and asserts a named refusal rather than an empty delta list.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: A
scores: 1,2,2,2,2
area: inference
plan: model-facts
---

# The OpenAI row's chat route cannot reach its own typed options, because the compatible factory builds it

## What

`@ai-sdk/openai` types `promptCacheKey`, `promptCacheOptions`, `promptCacheRetention`, `serviceTier`, `safetyIdentifier`, `logitBias`, `user` and `prediction` on its chat model. The OpenAI row's chat route is built by `createOpenAICompatible`, which models none of them (its chat options file is sampler-only), while the same row's `/responses` route is built natively and already receives the cache trio (`backends/openai-compat/responses.ts:99-111`). So one route of one server can set fields its sibling route cannot, and the difference is the factory rather than the api.

## Why

The plan says the route decides the spelling. Here the factory is chosen by a branch inside `model.ts` instead, so the same server's two routes are built by two different SDKs and only one can express its own options. That is a route fact hiding in code.

## Done when

Which factory builds a route is a property of the route's wire and dialect rather than a branch in `model.ts`, and the OpenAI row's chat route can set the cache and routing fields its model types; a case shows a cache key and a service tier reaching the chat body on that row, and the compatible factory still serving the rows that need its permissive body.

## Evidence

Filled at landing: what ran and where its output is.

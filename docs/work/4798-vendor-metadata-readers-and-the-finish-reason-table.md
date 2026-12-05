---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Vendor metadata readers and the finish-reason table restate SDK types by hand

## What

`anthropic-messages/refusal.ts` and `google/refusal.ts` restate metadata fields the SDK types (`AnthropicMessageMetadata`, `GoogleProviderMetadata`), and `normalizeFinishReason` in `contract/chat.ts` mixes the V4 unified reasons with agent-sdk raw reasons and keeps a V2 `unknown`. Bind the schemas with `satisfies z.ZodType<Pick<...>>`, read the V4 path through a total `Record<LanguageModelV4FinishReason["unified"], ...>`, and keep the agent-sdk raw table separate. Coordinate the Anthropic `iterations` branch with 3600.

## Why

An SDK change to these fields or to the unified reasons compiles green today.

## Done when

Both metadata schemas are bound to the SDK types, the V4 finish table is a total `Record` over the unified reasons, a planted wrong field fails `tsc`, and `unknown` is gone or has a named producer.

## Evidence

Filled at landing: what ran and where its output is.

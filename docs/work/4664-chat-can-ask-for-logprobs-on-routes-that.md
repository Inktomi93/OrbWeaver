---
kind: work
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 2,1,1,1,2
area: inference
plan: model-facts
---

# Chat can ask for logprobs on routes that return them

## What

Add a logprob depth to the chat capability, the request and the result. A route that returns token logprobs states the depth it supports. The preset or turn can ask for logprobs, the builder sends `logprobs`/`top_logprobs` (or the wire's own spelling) only on a route that states support, and the stored variant keeps the returned tokens with their alternatives so a debug view can read them. A route that does not offer logprobs refuses the ask by name with a witness and never drops it silently. `n` (several candidates per call) stays out: one reply per turn is the product shape.

## Why

Owner ruling: support logprobs where the vendor supports them. They are cheap, native on the OpenAI-compatible wires, and useful for scoring and debugging a reply. Their absence is invisible today, because a route that offers them is never asked.

## Done when

The capability states a logprob depth per route, from the vendor docs and live probes: OpenAI Chat and Responses, OpenRouter, DeepSeek, LiteRouter, NanoGPT and Gemini (`responseLogprobs`/`logprobs`). Anthropic is stated as not offering it. A turn that asks gets the logprobs stored on its variant and readable through a chat read. A route without them refuses the ask by name. Cases pin one route that sends and reads them, and one that refuses.

## Evidence

Filled at landing: what ran and where its output is.

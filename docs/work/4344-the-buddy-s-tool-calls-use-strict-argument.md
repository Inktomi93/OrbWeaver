---
kind: work
status: open
updated: 2026-11-30
priority: P2
challenge: B
area: buddy
plan: buddy
---

# The buddy's tool calls use strict argument schemas where the connection supports them

## What

Send the buddy's tool definitions with strict schema enforcement wherever the resolved connection supports it (vLLM guided decoding, an OpenAI-style `strict`, an Anthropic strict tool schema), so the provider constrains the arguments as they are generated. The host-side parse stays as the backstop, and the capability comes from the connection's resolved features, never a hard-coded provider list.

## Why

In a live build on the local 27B, three of about 130 calls used a wrong argument key, and each cost a step and its tokens. This pairs with 4337 on sampling for structured calls.

## Done when

On a strict-capable connection the request carries the strict schemas, and a scripted malformed call cannot occur. On a connection without the feature the request is unchanged. Both are covered by loop wire cases.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,2,2,1
area: inference
lane: inference-resolution
plan: model-facts
---

# Seven direct-measured Anthropic rows match the wire and not the provider

## What

`packages/inference/src/capability/sources/curated/anthropic.ts` carries rows whose `match` names `wire: "anthropic-messages"` with no `provider` — sampling, reasoning, system-row turns, tail-system turns and prefill among them. Any other endpoint on that wire, including an OpenRouter Messages route or a user-authored Anthropic-shaped server, matches them, so a direct Anthropic measurement describes a route it was never taken on.

## Why

A measurement is evidence about the route it was taken on. A wire-only match turns it into a statement about every server that speaks the protocol, which is the same class of mistake as a router's catalog being read as the model.

## Done when

Those rows name `provider: "anthropic"` (or an explicit route), a case pins that an OpenRouter Messages route does not inherit a direct Anthropic measurement, and any remaining wire-only row is there because the fact is genuinely wire-wide and says so.

## Evidence

Filled at landing: what ran and where its output is.

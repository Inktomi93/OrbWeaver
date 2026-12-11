---
kind: tooling
status: doing
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,0,1,1
area: testing
lane: wt/agent-afb32c4d734c56970
plan: model-facts
---

# A scoring corpus responder stores logprobs on a composed reply

## What

Add a corpus responder that returns token logprobs, so a reply composed through the production door stores scores, and `variant-wire-logprobs.ct.tsx` drops its `chat.getVariantWire` override.

## Why

No corpus responder produces logprobs (`tests/support` holds only a refused-model row), so the logprobs CT fakes its token scores by overriding the variant wire instead of running the product.

## Done when

`variant-wire-logprobs.ct.tsx` passes with no `getVariantWire` override, reading scores stored from a corpus reply.

## Evidence

Filled at landing: what ran and where its output is.

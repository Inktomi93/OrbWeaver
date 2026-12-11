---
kind: work
status: open
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,1,1,2
area: inference
plan: model-facts
---

# Untyped inference request bodies get a typed shape so their keys are checked

## What

Follow-up the owner approved with the vocabulary rule (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Give each untyped body or `string` slot below a type drawn from the registered body-key vocabularies, so `orb/vocabulary-literal` sees every spelled key:

- `packages/inference/src/backends/openai-compat/raw-tap.ts:84,129,144,159`: `reasoning_content` in a delta key list and witness tables typed `string`.
- `packages/inference/src/backends/openai-compat/image-embed.ts:112`: `add_generation_prompt` and `messages` as identifier keys of an untyped body.
- `packages/contracts/src/inference/builtin-providers.ts:498`: `reasoningKeys` is a `string[]`. The delta-key vocabulary lives in inference, which contracts cannot import, so it moves to contracts first.
- `packages/inference/src/catalog/readers/literouter.ts:94`: `EFFORT_PARAMETER = "reasoning_effort"`, a `supported_parameters` member naming the body key.

## Why

Body-key drift such as `reasoning_content` was the most common bare-literal finding in the sweeps, and an untyped body hides its keys from the rule.

## Done when

- [ ] Every listed body has a typed shape, and a misspelled key in one of them fails lint or `tsc`.
- [ ] The body suites pass on every wire the bodies serve.

## Evidence

Filled at landing: what ran and where its output is.

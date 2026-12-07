---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,2,1,1
area: inference
lane: wt/agent-a2ec2ce0fd8ffc78e
plan: custom-endpoints
---

# A Custom endpoint sends only the OpenAI chat standard unless the user says more

## What

Unbake the `custom-openai` row and the unknown-server sampler default.

- Keep only `diagnostics` and `detectServer` on the row.
- Remove `thinkingOff: chat_template_kwargs`, `imageEmbedApi: vllm-messages` and `errorSpellings: [chat-template-roles]`.
- Replace the two `VLLM_SAMPLING` catch-all rows in `capability/sources/curated/local-servers.ts` with the OpenAI standard set.
- Check the frozen fingerprint copies in `packages/server/src/primitives/embedding-generation/legacy-features.ts` still hold.

Owner (deja:61275a0a-0c69-4e70-a7df-96caa953232b): "the behave as thing and vllm specifics outside of vllm are just an artifact from bits designing for our box not everyone elses".

## Why

Every Custom server today is sent vLLM-only fields and offered vLLM's sliders, against Tier-3b section 10's rule that an endpoint row bakes nothing.

## Done when

A `runChatTurn` case on an undetected Custom connection sends none of `chat_template_kwargs`, `top_k`, `min_p` or `repetition_penalty`, proved red on the current row, and the preset deck shows only the standard knobs for it.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# Own-server samplers ride every api the server serves, and a wire that cannot carry them warns

## What

The sampling planner's `CARRIAGE` table in `packages/inference/src/plan/sampling.ts` is keyed by api alone, so `responses` and `anthropic-messages` drop every extended sampler for every server. vLLM's own request schemas take them on all three routes it serves: `ResponsesRequest` (`vllm/entrypoints/openai/responses/protocol.py`) carries `vllm_xargs`, `top_k`, `min_p` and `repetition_penalty` into `SamplingParams.extra_args`, and `AnthropicMessagesRequest` (`vllm/entrypoints/anthropic/protocol.py`) carries `vllm_xargs` and `top_k`. Make carriage a fact of the route: a row that declares a `samplerEnvelope` carries the envelope and the knobs its server takes on every api it serves, through the fetch wrapper's body shaping where the SDK models no field. Where a wire truly cannot carry an own-server opt-in (OpenAI and Anthropic proper, Google, agent-sdk), it raises `own_server_features_ignored` naming the dropped features, as the chat-completions turn already does (D359), and the D359 sentence states every wire again.

## Why

Owner: a local server such as vLLM serving its Responses or Anthropic route should still take our samplers. The witness rule: a stated opt-in is carried or refused by name, never dropped in silence.

## Done when

A vLLM-style row declaring `vllm-xargs` sends the envelope and its knobs on chat-completions, responses and anthropic-messages, each proven by a captured body; a wire that cannot carry them raises the warning with the features named, with a case per wire; the `CARRIAGE` table reads the route, so a new api or server fails `tsc` until it states its carriage.

## Evidence

Filled at landing: what ran and where its output is.

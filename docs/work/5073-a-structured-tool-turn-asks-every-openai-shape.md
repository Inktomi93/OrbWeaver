---
kind: bug
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,1,1,1,1
area: inference
lane: wt/agent-a574d81281ba09353
plan: model-facts
---

# A structured tool turn asks every OpenAI shape for one call

## What

`plan/structured.ts` marks a tool-vehicle structured turn `parallelToolCalls: false`. Three body shapes read only the user's `parallelOff` and never send that flag:

- compatible (`openai-compat/chat-shapes.ts`)
- OpenAI-native chat (same file)
- Responses (`openai-compat/responses.ts`)

The fix:

- Fold the plan's flag into `composed.tools.parallelOff` in `plan/compose.ts`.
- Guard it with the existing feature gate, `features.parallelToolControl` plus `honoursParallelControl`, exposed as one predicate from `plan/tools.ts`.
- Delete the ungated read in the OpenRouter shape.

Recon: `reports/inference-crunch/recon-5057.md`.

## Why

`plan/reply.ts` `structuredChatResult` takes the first call named for the format. A second parallel call is silently demoted to a stray tool call nothing runs. Anthropic and OpenRouter send the flag; the three OpenAI-shaped bodies drop it.

vLLM, llama.cpp and OpenAI all read `parallel_tool_calls`. Some vLLM tool parsers refuse `parallel_tool_calls=false` (docs.vllm.ai `features/tool_calling`). The parser is a per-server launch flag we cannot read, so the vLLM row keeps sending the field by default. A server whose parser refuses it states `parallelControl: false` on its connection. Item 5072 offers that as the one-click fix when the refusal names the field.

## Done when

Through the production composer, a structured tool-vehicle turn on a route whose gate allows the field puts `parallel_tool_calls: false` on each of the four bodies: compatible, OpenAI-native chat, Responses and OpenRouter. A route stating `parallelControl: false` sends nothing. Prove it red first.

`chat-shapes.ts` no longer reads `plan.parallelToolCalls`.

## Evidence

Filled at landing: what ran and where its output is.

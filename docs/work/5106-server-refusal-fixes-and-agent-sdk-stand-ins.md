---
kind: work
status: open
updated: 2026-12-08
priority: P2
challenge: B
scores: 2,1,1,1,2
area: inference
plan: model-facts
---

# Server refusal fixes and agent-sdk stand-ins carry no chat or client words

## What

- `packages/inference/src/backends/openai-compat/server-refusals.ts` `CHAT_TEMPLATE_ROLES_FIX` and the `llama-cpp-jinja` and `literouter-reasoning-cap` messages: return the fact (`serverFact`, the knob or setting it names) and let the client word the fix from its own label constants. The copy names "Adjacent-role merging" and "Override on tool calls", which no client label spells.
- `packages/inference/src/backends/agent-sdk/seed-copy.ts` `GREETING_USER_COPY` and `packages/inference/src/contract/chat.ts` `AGENT_CONTINUATION_PROMPT_STUB`: take the user-first stand-in and the continuation prompt from the caller with the assembled history, or use neutral host words that state no scene.

## Why

Inference holds client UI labels that have already drifted from the client, and authors roleplay text that buddy and side-generation turns also receive.

## Done when

`rg` finds no preset or Advanced control label and no scene text in `packages/inference/src`, and a CT or client test shows the refusal fix worded from the client's label constants.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: open
updated: 2026-12-06
priority: P1
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# OpenAI Chat routes state the tool-and-effort rules the vendor enforces

## What

State `requiresReasoningOff` on the Chat route for GPT-5.4, 5.4-mini, 5.4-nano, 5.5 and every 5.6 id, so a tool turn at a set effort goes to Responses instead. State no tools on Chat for `gpt-6-astra`. Add a curated row for `chat-latest` with its tools and structured output. Stop offering the Chat route for the pro, codex and healthcare ids, which answer 404 there. Send effort `max` on Responses where the model takes it, instead of `xhigh`.

## Why

`docs/law/model-matrix-openai.md`: on Chat these models refuse a tool turn above effort none. The SDK silently forces effort none, so thinking is dropped without notice and the recorded effort is wrong. Astra's Chat route throws in the SDK before sending. `chat-latest` matches no row, so its tools are dropped.

## Done when

Resolve cases show a tool turn at effort medium on GPT-5.5 routing to Responses with the effort kept, Astra on Chat offering no tools, `chat-latest` sending tools, and `max` reaching Responses.

## Evidence

Filled at landing: what ran and where its output is.

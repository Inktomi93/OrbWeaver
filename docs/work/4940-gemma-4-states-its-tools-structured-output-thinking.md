---
kind: bug
status: open
updated: 2026-12-06
priority: P1
challenge: C
scores: 1,1,1,1,1
area: inference
plan: model-facts
---

# Gemma 4 states its tools, structured output, thinking and image input

## What

Add a `^(models/)?gemma-4-` curated row on the native and compat Gemini routes. Tools: native AUTO and ANY, compat auto. Native structured output is `schema`. Thinking is effort mode through `thinkingLevel`, and `thinkingBudget` is refused. Image input and implicit caching are on. On the compat route the model's thought text arrives as a `<thought>` tag inside the reply. Strip it into reasoning, or do not offer compat Gemma rows.

## Why

Gemma 4 has no curated row, so tools, structured output and thinking fall to the floor and are dropped, though the vendor serves all three (`docs/law/model-matrix-google-gemini.md`, probes GM1-GM9 and C22).

## Done when

A Gemma 4 tool turn, schema turn and effort turn each send their fields on the native route, pinned by resolve cases. A compat reply never shows thought text in the message.

## Evidence

Filled at landing: what ran and where its output is.

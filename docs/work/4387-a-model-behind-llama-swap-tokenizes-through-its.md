---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: connections
---

# A model behind llama-swap tokenizes through its own server or says the tokenizer is unavailable

## What

The vLLM row posts `/tokenize` at the connection's root. Behind llama-swap, which has no such route, word-keyed logit bias and the tokenize editor get a 404, and how that code handles it is unchecked.

## Why

A user serving models through llama-swap would see word bias silently do nothing or the editor fail.

## Done when

Behind llama-swap, a ready model tokenizes through its own server, and otherwise the editor and word bias say the tokenizer is unavailable, never loading a stopped model; a scripted-edge test covers both paths.

## Evidence

Filled at landing: what ran and where its output is.

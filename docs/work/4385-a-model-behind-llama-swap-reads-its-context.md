---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: connections
---

# A model behind llama-swap reads its context window from its own server

## What

Behind llama-swap, a detected vLLM model's catalog is still read from llama-swap's own model list, which carries no `max_model_len`, so the model's context window comes back unstated.

## Why

Without the window, prompt budgeting and compaction fall back to defaults for every model a user serves through llama-swap.

## Done when

For a loaded model behind llama-swap, the catalog reads that model's own server through its upstream address and reports its real context window, without ever loading a stopped model; a scripted-edge test with real bodies covers it.

## Evidence

Filled at landing: what ran and where its output is.

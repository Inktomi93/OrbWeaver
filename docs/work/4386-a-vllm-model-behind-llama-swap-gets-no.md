---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: connections
---

# A vLLM model behind llama-swap gets no sleep or wake calls at the proxy root

## What

Once a model behind llama-swap is detected as vLLM, the connection takes vLLM's sleep settings, and `/is_sleeping` and `/wake_up` are sent to llama-swap's own root, not the model's server. What llama-swap answers there and what the sleep code does with it is unchecked.

## Why

A sleep or wake call at the wrong address can fail every turn, or wake a model llama-swap already manages; llama-swap loads and unloads models itself.

## Done when

Behind a proxy that manages model lifetimes, the connection sends no sleep or wake call, or sends it to the ready model's own server only, with a scripted-edge test of each path and no request that loads a stopped model.

## Evidence

Filled at landing: what ran and where its output is.

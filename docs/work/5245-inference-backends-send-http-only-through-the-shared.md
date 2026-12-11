---
kind: tooling
status: open
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: model-facts
---

# Inference backends send HTTP only through the shared request door

## What

Owner request as in the sibling capped-reader item (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). Refuse a raw global `fetch` call in `packages/inference/src/backends/**` outside `packages/inference/src/backends/http/`, so every request gets the shared deadline, classification and error wrapping; move existing sites.

## Why

Rerank, image embed, image generation and tokenize each shipped without a deadline or the shared classification because they called fetch directly.

## Done when

- [ ] The rule is on at zero, with a rule test for a refused raw fetch and an admitted door call.
- [ ] Every former site goes through the shared door, with its suites green.

## Evidence

Filled at landing: what ran and where its output is.

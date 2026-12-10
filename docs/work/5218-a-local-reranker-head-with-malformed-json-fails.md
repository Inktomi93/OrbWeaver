---
kind: bug
status: open
updated: 2026-12-10
priority: P3
challenge: D
scores: 0,0,1,0,0
area: inference
plan: model-facts
---

# A local reranker head with malformed JSON fails as a typed provider error

## What

The local-light reranker head loader parses the safetensors header and each module's config file with a bare JSON parse ahead of its schema check. A file that is not JSON escapes as a raw syntax error, while every sibling failure in the same loader is the typed head error. Route both parses through the head error.

## Why

A corrupt or partial download surfaces as an untyped fault, which callers treat as a programming error rather than a model that cannot load.

## Done when

A loader test with a config file and a safetensors header that are not JSON sees the typed head error for each, red against the current tree.

## Evidence

Filled at landing: what ran and where its output is.

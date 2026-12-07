---
kind: bug
status: doing
updated: 2026-12-07
priority: P3
challenge: B
scores: 1,2,1,1,1
area: inference
lane: wt/agent-a6f5acd1bd010d8eb
plan: model-facts
---

# The dynamic-system cache warning is reached or removed

## What

Find the turn that raises `cache_system_dynamic` (by reading, a Responses turn with `cacheSystem` on and a system half that changes per turn) and pin it through `runChatTurn`, or prove it unreachable and delete it.

## Why

The wire-layer pass found no case reaching the warning, and probe turns on the DeepSeek and OpenAI Responses rows did not raise it, so either the condition is wrong or the warning is dead.

## Done when

A case raises the warning with its stated fields, proved red, or the branch is removed with the evidence recorded.

## Evidence

Filled at landing: what ran and where its output is.

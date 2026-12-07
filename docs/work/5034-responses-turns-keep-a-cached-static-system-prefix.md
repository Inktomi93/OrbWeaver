---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: B
scores: 1,2,1,1,1
area: inference
lane: wt/agent-ac85420d12224004a
plan: model-facts
---

# Responses turns keep a cached static system prefix

## What

Split the system prompt on the Responses route the way the chat routes do, so the static half stays a cacheable prefix when a per-turn half is present.

## Why

Responses never splits the system prompt, so any turn with a per-turn system half loses its cached static prefix on that route; found while pinning the dynamic-system cache warning.

## Done when

A Responses turn with a per-turn system half sends the static half as its own cached block, pinned through `runChatTurn`.

## Evidence

Filled at landing: what ran and where its output is.

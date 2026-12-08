---
kind: bug
status: doing
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a132ca9d375ba1a2a
plan: custom-endpoints
---

# A tool-recursion request keeps its tail note at the role floor

## What

SHAPE leaves a trailing system note where `midConversationSystem` holds. The tool loop in `packages/server/src/domain/chat/engine/pipeline.ts` then appends tool rows after it. On a route with `historySystemRows: false` (OpenRouter claude-opus-5), the floor folds the note on the recursion request, so the request misses the cache and raises a notice. Place the note so the recursion request is already legal.

## Why

Found by the 5094 leftovers lane: every tool round on that route reshapes and misses the cache.

## Done when

A tool-recursion turn on such a route shows no reshape warning and the same prefix on round two, proved red first through `runChatTurn`.

## Evidence

Filled at landing: what ran and where its output is.

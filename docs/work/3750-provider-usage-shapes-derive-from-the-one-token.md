---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 2,1,1,0,1
area: inference
lane: wt/agent-a9335882c567531f6
plan: model-facts
---

# Provider usage shapes derive from the one token usage schema

## What

cacheReadTokens and its siblings are spelled in tokenUsageSchema (packages/contracts/src/inference/usage.ts), in ProviderTurnUsage and ProviderCacheLog (packages/inference/src/contract/http.ts) and in an interface and schema pair in packages/contracts/src/chat/messages.ts. Stats holds signed sums and may need its own shape.

## Why

Usage counts are spelled several times and a renamed or added count drifts.

## Done when

Each usage shape derives from tokenUsageSchema by Pick or extend, or states in its header why it is a different concept; the Stats shape is judged with the reason recorded; inference and chat usage tests pass.

## Evidence

Filled at landing: what ran and where its output is.

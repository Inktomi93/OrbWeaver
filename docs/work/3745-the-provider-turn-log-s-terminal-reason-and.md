---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,0,0
area: inference
lane: wt/agent-a9335882c567531f6
plan: model-facts
---

# The provider turn log's terminal reason and key source are closed unions

## What

ProviderTurnLog in packages/inference/src/contract/agent-sdk-backend.ts types terminalReason and apiKeySource as string.

## Why

A loose string accepts any spelling and no reader can switch on it exhaustively.

## Done when

Both fields are importable tuples with derived unions, the runner writes only members, and an unknown SDK value maps to a named member at the parse.

## Evidence

Filled at landing: what ran and where its output is.

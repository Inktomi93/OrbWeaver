---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-aab4fc8d904a1dbab
plan: model-facts
---

# Opus 4.5 sends an effort beside its thinking budget

## What

Add a capability leaf for an effort that rides beside a thinking budget, state it on Opus 4.5, and have the Anthropic body read it.

## Why

The vendor docs offer an effort beside a budget on Opus 4.5 and no leaf carries it, so a stated effort is lost on budget turns.

## Done when

An Opus 4.5 turn with a budget and an effort sends both, pinned by a wire case through `runChatTurn`.

## Evidence

Filled at landing: what ran and where its output is.

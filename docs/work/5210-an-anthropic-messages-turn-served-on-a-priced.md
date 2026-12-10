---
kind: bug
status: open
updated: 2026-12-10
priority: P3
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# An Anthropic Messages turn served on a priced tier notes the tier its cost is recorded at

## What

The Messages reply's usage names the service tier that served the turn (standard, priority or batch). runAnthropicChatTurn reads none of it, where the OpenAI-compatible runners note a tier served apart from the standard one and the Google runner does the same. Read the reply's tier, say so when it is not the one the recorded cost prices, and record the answer in the turn-step table in tooling/src/eslint/inference-turn-steps.ts.

## Why

A priority turn bills above the standard rate, so a cost recorded at the standard rate with no note is a quiet undercount. The turn-step table lists this skip as unread, not as right.

## Done when

A Messages turn whose reply names a non-standard tier carries the note, a standard turn says nothing, the case failed first, and the table's servicePricing answer for anthropic-messages is runs.

## Evidence

Filled at landing: what ran and where its output is.

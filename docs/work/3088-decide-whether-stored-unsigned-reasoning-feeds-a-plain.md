---
kind: decision
status: open
updated: 2026-12-05
priority: P2
challenge: C
scores: 1,1,0,0,1
area: inference
plan: model-facts
---

# Decide whether stored unsigned reasoning feeds a plain-text replay

## What

The prompt pass already carries reasoning parts. `carryReasoningParts` in `packages/server/src/domain/chat/substrate/wire-history.ts` carries them on the conversation step, and `resolveCarryReasoning` in `packages/inference/src/plan/reasoning.ts` resolves the off, tool-chain and conversation steps and the unsupported replay, with the `carry_reasoning_downgraded` warning. No ADR or law clause records this behaviour as the ruling; `docs/law/Tier-3b-Providers.md` names an optional reasoning carry in passing only.

## Why

The prompt pass reads no reasoning; a replay step would be the only path reasoning reaches a prompt.

## Done when

The shipped reasoning carry is recorded as a ruling in an ADR or the inference law with each step's behaviour, and the existing tests that hold each step are cited from it.

## Evidence

Filled at landing: what ran and where its output is.

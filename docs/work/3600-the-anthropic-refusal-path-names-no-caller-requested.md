---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,1,1,1
area: inference
plan: model-facts
---

# The anthropic refusal path names no caller-requested fallback and keeps no unreachable branch

## What

`packages/inference/src/backends/anthropic-messages/refusal.ts` still describes a caller that asked for `fallbacks` and keeps a `fallback_message` branch, although the extras allowlist in `packages/inference/src/backends/anthropic-messages/extras.ts` refuses `fallbacks` (ruling 6 of `docs/law/ai-sdk-surface.md`). Close the branch with a type or delete it, and fix the header. The dropped-sampler half is met: the planner owns the drops, and `tests/inference/plan/sampling.int.test.ts` and `tests/inference/plan/reasoning.int.test.ts` pin `samplerOrder` and `thinkingBudgetTokens`.

## Why

A knob that only one case proves can regress unseen, and a comment that describes a removed path sends the next author into dead code.

## Done when

`refusal.ts` names no caller-requested fallback and has no unreachable branch; the anthropic refusal case still passes.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: open
updated: 2026-12-10
priority: P2
challenge: B
scores: 2,1,2,1,2
area: inference
plan: model-facts
---

# Reasoning on with Model default sends thinking on budget-mode models too

## What

Extend the Reasoning-on default to budget-mode models that are off by default: with Reasoning on and no effort, Opus 4.5 and Sonnet 4.5 send thinking at the model's default effort or budget, not `thinking: disabled`. `effectiveEffort` in `packages/inference/src/plan/reasoning.ts` fires only for `mode === "effort"` today.

## Why

Owner ruling that a Reasoning switch reading on must send thinking; the first fix covered effort-mode models only, and both code review and UX review saw a direct `claude-opus-4-5-20251101` turn still send `thinking: disabled` (`reports/code-reviewer/2026-12-10-wrapup-fixes.md` P2-C).

## Done when

A resolve test over the real Opus 4.5 and Sonnet 4.5 curated facts sends thinking with Reasoning on and no effort, red against the effort-only branch, and the readout for that preset reads thinking as sent.

## Evidence

Filled at landing: what ran and where its output is.

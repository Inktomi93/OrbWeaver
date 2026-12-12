---
kind: bug
status: doing
updated: 2026-12-12
priority: P2
challenge: B
scores: 2,1,2,1,1
area: inference
lane: wt/agent-a6164f7b4aaab9418
plan: inference-flow
---

# Provider text never reaches a turn error unscrubbed

## What

A `/responses` frame the wire refuses puts its text into a `ProviderError` (`responses-dialect.ts` `refuseFrame`), and `server-refusals.ts` passes any `ProviderError` through unscrubbed, so an echoed key lands in the turn error. Sweep every backend for the same pass-through. Source: `reports/code-reviewer/2026-12-11-inference-read-2-openai-compat.md` F1.

## Why

`docs/law/Tier-3b-Providers.md` §10.14: secrets never reach an error a user or room member reads.

## Done when

An echoed key in any refused frame is masked in the turn error, proven red first, with the backend sweep's result recorded.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: open
updated: 2026-12-08
priority: P2
challenge: B
scores: 1,1,2,1,1
area: inference
plan: model-facts
---

# Claude 4.6 rows state adaptive thinking on every route

## What

Split the Opus and Sonnet 4.6 ids out of the shared 4.5 rows in `packages/inference/src/capability/sources/curated/anthropic.ts` and give them `mode: "adaptive"`, and widen the measured OpenRouter adaptive row to 4.6. Evidence: `reports/inference-reasoning-audit/2026-12-08-verified.md`, C1.

## Why

With the 4.6 rows on `effort`, a pinned or fallback OpenRouter chat-completions turn sends `max` as `xhigh`, which OpenRouter runs as `high` without a warning. A preset with no effort will start thinking at the house default on 4.6, as on 4.7.

## Done when

A red-first planner case shows each route's body for 4.6 at every level: adaptive thinking with the asked effort, `max` reaching the wire as `max`.

## Evidence

Filled at landing: what ran and where its output is.

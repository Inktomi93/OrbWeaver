---
kind: bug
status: open
updated: 2026-12-08
priority: P2
challenge: B
scores: 1,2,1,1,1
area: inference
plan: model-facts
---

# Claude 4.5 budget models keep budget thinking on OpenRouter

## What

On OpenRouter, `anthropic/claude-opus-4.5`, `claude-sonnet-4.5` and `claude-haiku-4.5` fold `mode: "effort"` on every route, because the catalog rows carry no `supports_max_tokens` and `lowerTierModeKept` in `packages/inference/src/capability/synthesize.ts` keeps a curated budget mode only when they do. Probe the OpenRouter Messages and chat routes with `thinking.budget_tokens` and with adaptive thinking on Haiku 4.5, then state the measured mode per route. Evidence: `reports/code-reviewer/inference-reasoning-stretch.md`, A1, outside the range.

## Why

A stated effort on the Messages route goes out as adaptive thinking, which the curated Claude 4.5 rows cite as a 400, and the interleaved-thinking beta never fires there.

## Done when

A catalog-loaded case shows each 4.5 id's folded mode on each OpenRouter route matching the probe, and a stated effort on Haiku 4.5 reaches the wire in a form the probe accepted.

## Evidence

Filled at landing: what ran and where its output is.

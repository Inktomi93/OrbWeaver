---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,0,2,0,1
area: inference
plan: model-facts
---

# Haiku 5.5, Opus 4.6 and Sonnet 4.6 state their real window, output and thinking on the direct wire

## What

Add curated cells for `claude-haiku-5-5` (1,000,000 window, 128,000 output, adaptive thinking on by default, efforts low to max, `disabled` allowed) and for `claude-opus-4-6` and `claude-sonnet-4-6` (1,000,000 window, 128,000 output). Rows: `packages/inference/src/capability/sources/curated/anthropic.ts:110-159` (family base), `:308-350` (4.6 rows) and `:442-456`, `:825-842` (the Haiku 5.5 rows); reasoning mode `none` comes from `packages/contracts/src/inference/capability/generation.ts:533`.

## Why

The live Models API reports `max_input_tokens` 1000000 and `max_tokens` 128000 for all three, and Haiku 5.5 accepts `adaptive` thinking and all five efforts. The direct row resolves 200000 and 64000, and Haiku 5.5 gets no reasoning, so users get a fifth of the window, half the output and no effort dial (<https://platform.claude.com/docs/en/models/haiku-5-5/overview>, <https://platform.claude.com/docs/en/build-with-claude/effort>, `docs/law/anthropic-api-surface-replies.md`).

## Done when

The capability table test resolves those windows, output ceilings and thinking modes for each id on the `anthropic` route.

## Evidence

Filled at landing: what ran and where its output is.

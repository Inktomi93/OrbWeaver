---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 1,2,1,1,1
area: inference
plan: model-facts
---

# The NanoGPT thinking default comes from the vendor and not from an assumption

## What

Replace the `default: true` thinking assumption in `nanoGptThinking` (`packages/inference/src/catalog/endpoint.ts:310-324`) with a stated default: `reasoningAlwaysOn` from `GET /api/models/{id}/providers`, or `none` in `reasoning_efforts` read as default off where the docs say so. Where neither states it, leave the default unstated.

## Why

Live, with no effort field `deepseek/deepseek-v4-flash-latest` and `minimax/minimax-m3` answered with no `reasoning` and `reasoning_tokens: 0`, though both list efforts, so the UI shows thinking on while the model runs without it (`docs/law/nanogpt-api-surface.md`, <https://docs.nano-gpt.com/api-reference/miscellaneous/extended-thinking>).

## Done when

`deepseek/deepseek-v4-flash-latest` shows thinking off by default and `anthropic/claude-opus-5.5` shows it locked on, checked by a catalog case on recorded rows.

## Evidence

Filled at landing: what ran and where its output is.

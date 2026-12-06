---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 2,2,2,1,1
area: inference
plan: model-facts
---

# A speed fast extra only reaches models that run fast mode

## What

State fast-mode support per model in a curated cell. Drop the `speed` extra with a `custom_parameters_ignored` warning on a model without it. `anthropicExtras` places `speed` for any model (`packages/inference/src/backends/anthropic-messages/extras.ts:55-70`), and `@ai-sdk/anthropic` sends it unconditionally although its own model table marks `speed: false` per model.

## Why

Live, Haiku 5.5 with `speed: "fast"` and the beta header answers 400 `'claude-haiku-5-5' does not support the speed parameter`. The extra lives on the connection, so every model on it that lacks fast mode fails until the user removes the key (<https://platform.claude.com/docs/en/build-with-claude/fast-mode>, `docs/law/anthropic-api-surface-replies.md`).

## Done when

A connection with `speed: "fast"` runs a Haiku 5.5 turn with the warning and no `speed` on the wire, and an Opus 5.5 turn with `usage.speed: "fast"`.

## Evidence

Filled at landing: what ran and where its output is.

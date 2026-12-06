---
kind: work
status: open
updated: 2026-12-06
priority: P2
challenge: B
scores: 2,2,2,1,1
area: inference
plan: model-facts
---

# The direct Anthropic wire reads model facts from the Models API

## What

Parse `max_input_tokens`, `max_tokens`, `capabilities.thinking.types`, `capabilities.effort`, `structured_outputs`, `image_input`, `pdf_input` and `lifecycle` in `fetchAnthropicModels` and fold them as an advertised source for the `anthropic-messages` wire. `modelsSchema` keeps only `id` and `display_name` (`packages/inference/src/backends/anthropic-messages/index.ts:36,57-68`), and `packages/inference/src/capability/sources/advertised/` has no Anthropic file. Feed `lifecycle` into the shutdown-date field of the catalog entry.

## Why

The vendor publishes every per-model fact the curated rows restate by hand, and the live list matched the docs table on every id the probe key sees. Wrong curated windows and missing efforts are the symptom, and the next new model repeats it (<https://platform.claude.com/docs/en/api/models/list>, `docs/law/anthropic-api-surface-replies.md`).

## Done when

A model id that no curated row names resolves its window, output ceiling and thinking modes from the list, shown by a catalog case on a recorded Models API answer.

## Evidence

Filled at landing: what ran and where its output is.

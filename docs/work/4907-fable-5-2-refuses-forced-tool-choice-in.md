---
kind: bug
status: open
updated: 2026-12-06
priority: P2
challenge: C
scores: 1,0,2,1,1
area: inference
plan: model-facts
---

# Fable 5.2 refuses forced tool choice in its capability

## What

Extend `requiredChoice: false` and `namedChoice: false` to `claude-fable-5-2`. The refusal rows anchor the model pattern with `(?![0-9])`, so 5.2 falls outside them (`packages/inference/src/capability/sources/curated/anthropic.ts:218-243,394-418,541-563`). Mythos 5.2 stays as it is: the probe key has no Mythos access, so it is unprobed.

## Why

Live, Fable 5.2 answers 400 `tool_choice: type "tool" and "any" are not supported for this model`, as Opus 5.5 does. The SDK quietly rewrites the choice to `auto` with only an `unsupported` warning, so a terminal tool or a tool-vehicle structured turn on the flagship model becomes optional (<https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools>, `docs/law/anthropic-api-surface-replies.md`).

## Done when

A terminal-tool turn and a tool-vehicle structured turn on `claude-fable-5-2` plan the documented fallback, and a capability case resolves both choices as refused.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: D
scores: 0,0,0,1,0
area: inference
plan: model-facts
---

# Drop the dead token-id length check in the openai-compatible tokenizer

## What

`spacedTokens.ids.length > 0` in `packages/inference/src/backends/openai-compat/tokens.ts` is redundant: removing it keeps every test green and no input reaches the branch it guards. Close it with a type or delete it. Source: `reports/lanes/2026-12-05-missing-tests-batch.md`.

## Why

An unreachable branch is figured out and closed, never left as harmless.

## Done when

The check is gone or the case it guards is typed away, and the tokenizer tests pass.

## Evidence

Filled at landing: what ran and where its output is.

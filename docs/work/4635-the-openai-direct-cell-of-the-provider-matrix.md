---
kind: bug
status: open
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,1,1,2,2
area: tests
plan: buddy
---

# The OpenAI direct cell of the provider matrix has never been measured

## What

The provider matrix measures each vendor's current medium model on a direct connection and through OpenRouter. Every reachable cell built, installed, enabled and ran a plugin; the OpenAI direct cell returned `401 expired_secret_key` from the models endpoint and was recorded unmeasurable. **Ruled: the direct OpenAI route leaves the matrix for now — OpenAI is measured through OpenRouter only**, so the matrix stops probing that account and the cell is a real measurement rather than a skip.

## Why

An unmeasured cell is not a passing one. The provider most likely to differ in tool-call shape is the one with no direct reading, and the matrix's own rule is that a provider whose key is absent is reported, never skipped quietly.

## Done when

The matrix's OpenAI cell is the OpenRouter route (`openai/gpt-5.5`), no direct OpenAI probe runs, the dead key-check code is gone, and every cell in the table is measured rather than reported unmeasurable. Re-adding the direct route is its own change when the owner wants it.

## Evidence

Filled at landing: what ran and where its output is.

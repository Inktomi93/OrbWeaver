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

The provider matrix measures each vendor's current medium model on a direct connection and through OpenRouter. Every reachable cell built, installed, enabled and ran a plugin; the OpenAI direct cell returned `401 expired_secret_key` from the models endpoint and was recorded unmeasurable rather than retried.

## Why

An unmeasured cell is not a passing one. The provider most likely to differ in tool-call shape is the one with no direct reading, and the matrix's own rule is that a provider whose key is absent is reported, never skipped quietly.

## Done when

The operator's OpenAI key is renewed and that one cell is re-run on the same case, with its model id, route, wall time and outcome recorded beside the others.

## Evidence

Filled at landing: what ran and where its output is.

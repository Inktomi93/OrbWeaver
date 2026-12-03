---
kind: work
status: doing
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,2,2,2
area: tests
lane: provider-matrix
plan: buddy
---

# No live matrix proves plugin authoring across the major providers and both routes

## What

Every live plugin proof so far used one or two models on one route: flash-next locally, `anthropic:claude-sonnet-5` via the catalog row, and a handful of earlier runs. The operator key table covers OpenRouter, Anthropic, Google, OpenAI and DeepSeek directly (`tooling/src/floor/process/operator-keys.ts:17-21`), and the app's own catalog carries the direct rows, but nothing has driven the same plugin task through each provider's current medium model on **both** a direct connection and OpenRouter.

The failure this hides is provider-shaped: tool-call formatting, structured output, window facts and finish reasons differ per vendor, and a plugin build is the task that exercises all four at once.

## Why

The familiar is supposed to work on whatever connection its user has. A matrix that never crosses vendors cannot tell a provider bug from a model that was never offered a tool, and the first user on Gemini or GPT finds it instead.

## Done when

The plugin task runs on each provider's current medium model, direct and through OpenRouter, and each run's outcome is recorded with its model id, route, time, and a classification (built/installed/enabled/ran, still-running, refused, or model failure). A provider whose direct key is absent is reported as unmeasurable rather than skipped silently.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: D
scores: 1,0,0,0,0
area: inference
plan: model-facts
---

# Comments stop citing the uninstalled OpenRouter AI SDK provider

## What

From the vendors2 lane: comments in `packages/inference` cite `@openrouter/ai-sdk-provider`, which no `package.json` installs or pins. Re-cite each fact to `docs/law/openrouter-api-surface.md` or delete the comment.

## Why

A cite to a package the repo does not hold cannot be re-read, so the fact behind it is unverifiable.

## Done when

No comment names the package, and each fact it backed cites the OpenRouter law doc.

## Evidence

Filled at landing: what ran and where its output is.

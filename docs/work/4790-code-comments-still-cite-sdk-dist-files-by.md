---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: D
scores: 1,0,0,0,1
area: inference
plan: model-facts
---

# Code comments still cite SDK dist files by line number

## What

`docs/law/ai-sdk-surface.md` bars dist line numbers from code comments, and `packages/inference/src/backends/openai-compat/model.ts` plus three test files still carry them. Rewrite each as the fact, the greppable identifier and the `@pkg@version` stamp, the form the doc names. The sites are in the re-mine report.

## Why

A dist line number drifts on every patch release and reads as a precise cite nobody re-verifies.

## Done when

No comment under `packages/` or `tests/` cites a line number inside a `node_modules` dist file, checked by an rg over the dist-path pattern.

## Evidence

Filled at landing: what ran and where its output is.

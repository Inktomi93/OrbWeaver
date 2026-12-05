---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: model-facts
---

# Four typed prefer rules run on tests and tools but on no product package

## What

`prefer-nullish-coalescing`, `prefer-includes`, `prefer-regexp-exec` and `prefer-string-starts-ends-with` sit in `ASYNC_SAFETY_RULES`, which tests, node tools and showcase bundles use, while the `SOURCE` block every product package uses leaves them out. On `packages/inference/src` they find one site (`resolve/resolve-task.ts`, a `??=`). Measure each across `packages/`, fix the sites, and move them into the source rules. Source: `reports/lanes/2026-12-05-inference-lint-coverage.md` item A.

## Why

A rule that holds tests to a stricter standard than the product they test inverts the order of care.

## Done when

All four rules are on in the source block for every product package with zero sites.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: model-facts
---

# The blind-catch rule skips three packages

## What

`orb/no-blind-catch` runs on server, inference, db, client, kit, contracts and ui, and not on `packages/default-content`, `packages/showcase-plugins` or `packages/plugin-toolchain`, so a catch there that answers a constant without reading its error passes. Measure the rule on the three, fix the sites, and add them to its scope; type law 6 in `docs/law/Spine-TypeScript-and-Patterns.md` names the list. Source: the inference lint-coverage report.

## Why

Type law 6 holds every authored package to deciding a catch by its error's class.

## Done when

The rule runs on all three packages with zero sites and type law 6 names them.

## Evidence

Filled at landing: what ran and where its output is.

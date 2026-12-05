---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: D
scores: 1,0,0,0,1
area: inference
plan: model-facts
---

# Curated capability cites name SDK identifiers, not dist lines

## What

The `cite:` data strings in the curated rows under `packages/inference/src/capability/sources/curated/` still point at SDK dist files by line number, which the code-comment rule in `docs/law/ai-sdk-surface.md` (How code cites the SDK dists) bans for comments. Rewrite each to the identifier and the `@pkg@version` stamp. Source: `reports/lanes/2026-12-05-inference-sdk-binding-and-twins.md`.

## Why

A dist line drifts on every patch release, and the explain surface shows these cites to the user as evidence.

## Done when

No curated `cite:` string names a dist file with a line number; each names the identifier and the package version.

## Evidence

Filled at landing: what ran and where its output is.

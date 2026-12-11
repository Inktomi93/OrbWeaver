---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: B
scores: 2,1,1,1,2
area: server
plan: package-and-domain-layering
---

# The env load does not pull the inference package graph

## What

`packages/server/src/foundation/env/index.ts` imports the whole `@orb/inference` door to reach `availableClaudeExecutable`. That adds a large import cost to every env load: the dev launcher preflight, the boot, and every env-file test process. A narrower subpath import was reverted, because the providers-public-surface-only rule in D15 allows the single door only. Find a path that follows D15. One option is for the caller to inject the probe. Another is for the door to expose a light entry that the dependency rule allows.

## Why

Found while fixing env-file-load: each fresh env process now costs most of a second, which pushes the env tests past their budget.

## Done when

An env load imports no inference module graph, `pnpm depcruise` passes, and the env-file-load cases run inside the default budget without a slow tag.

## Evidence

Filled at landing: what ran and where its output is.

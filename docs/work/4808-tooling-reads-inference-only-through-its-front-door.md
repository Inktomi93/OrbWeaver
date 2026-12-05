---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,0,1,1
area: tooling
plan: model-facts
---

# Tooling reads inference only through its front door

## What

`tooling-no-provider-families` closes `backends/` and `contract/` only, so a tooling file can import `catalog/`, `identity/` or `roles/` internals of `packages/inference/src/`. Ruling (delegated): close it, because tooling has no deep import today. Source: `reports/lanes/2026-12-05-inference-gate-audit.md` item 4 and fork F1.

## Why

`docs/law/Tier-3b-Providers.md` §11 invariant 4 makes the `.` entry the whole public surface.

## Done when

The rule refuses every inference path but `index.ts` from tooling; `docs/law/Tier-3b-Providers.md` §12 changes in the same commit; the plants in the audit report fail `pnpm depcruise`.

## Evidence

Filled at landing: what ran and where its output is.

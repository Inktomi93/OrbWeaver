---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: D
scores: 0,0,0,1,0
area: tooling
plan: model-facts
---

# Three inference files keep Biome naming overrides they no longer need

## What

The Biome policy grants `useNamingConvention` overrides to `backends/openai-compat/images.ts`, `backends/openai-compat/reasoning.ts` and `backends/agent-sdk/verify.ts` in the inference package, and none of them produces a naming diagnostic without its override. Delete the three overrides in `tooling/src/biome-config/policy.config.ts`, regenerate, and check that each remaining inference override grants no wider format than its file needs. Source: `reports/lanes/2026-12-05-inference-lint-coverage.md` item B.

## Why

An exemption with nothing under it waits to excuse the next real finding.

## Done when

The three overrides are gone, `pnpm biome:check` passes, and the report lists each remaining inference override with the names it covers.

## Evidence

Filled at landing: what ran and where its output is.

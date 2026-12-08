---
kind: bug
status: open
updated: 2026-12-08
priority: P2
challenge: B
scores: 1,1,2,1,1
area: inference
plan: model-facts
---

# The OpenRouter credential firewall judges every OpenRouter module wherever it sits

## What

dep-cruiser rule `credential-firewall-openrouter-not-agent-sdk` in `.dependency-cruiser.ts` matches `catalog/openrouter.ts`, which moved to `packages/inference/src/catalog/readers/openrouter.ts`, so the rule judges no catalog module. Match every OpenRouter module by a pattern that names no directory, so a later move cannot blind it again. Plant an OpenRouter module importing `backends/agent-sdk/` and show the rule refuse it.

## Why

The Tier-3b-Providers law forbids any chain from an OpenRouter catalog or capability module to the agent-sdk backend. Nothing leaked, but the guard has not checked the catalog reader since the move.

## Done when

The rule matches `catalog/readers/openrouter.ts` and every `capability/sources/*/openrouter.ts`, a planted edge fails `pnpm depcruise`, and a security reviewer confirms the pattern.

## Evidence

Filled at landing: what ran and where its output is.

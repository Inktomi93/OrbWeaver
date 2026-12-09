---
kind: work
status: open
updated: 2026-12-09
priority: P3
challenge: C
scores: 1,1,1,1,1
area: contracts
blocked: on 5183
plan: package-and-domain-layering
---

# Contracts inference imports no feature module above it

## What

Move `chat/token-provenance.ts`, `chat/adjusted-knobs.ts` and `preset/response-cache.ts`, or the parts inference reads, into `contracts/src/inference` or below it, and add a rule that `contracts/src/inference` imports only itself and `identity`. Hazard: `chat/adjusted-knobs.ts` imports from `preset/controls`, so moving it as is adds an inference-to-preset edge; invert it so inference states the tuples and preset checks against them (`reports/code-reviewer/2026-12-09-contracts-package-audit.md`, F5). Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B5.

## Why

Three back edges from `inference/usage.ts`, `inference/warnings.ts` and `inference/cache-policy.ts` put the inference vocabulary inside the big contracts folder cycle.

## Done when

`contracts/src/inference` imports only itself and `identity`, and the rule refuses a planted edge.

## Evidence

Filled at landing: what ran and where its output is.

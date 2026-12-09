---
kind: decision
status: open
updated: 2026-12-09
priority: P2
challenge: B
scores: 2,2,1,1,2
area: contracts
plan: package-and-domain-layering
---

# Core-0 states what logic the contracts package may hold, and a check keeps the rest out

## What

Owner asked whether the contracts package has rules and whether it should: "its basically the wild west it seems" (deja:61275a0a-0c69-4e70-a7df-96caa953232b). Core-0 §2 says `packages/contracts` holds "cross-boundary types + zod schemas", yet the contracts audit (`reports/code-reviewer/2026-12-09-contracts-package-audit.md`) found most exported functions are wire meaning, a sizable share run on one side only, and some are shared engines. Recommended line, keep by consumer, not by form: a wire-meaning form over a contracts type stays at any consumer count; any logic two or more packages must compute identically stays; a domain-free engine moves to kit; a one-side engine, renderer or model prompt text moves to its package. Record it in Core-0 §2 and the contracts rule file. The check is a consumer census (extend the unwired `shapes` scan to functions), not a per-form lint, because form does not decide the line.

## Why

The law and the package disagree, so nothing decides where a new function goes, and logic in the most-depended-on package couples every consumer to it.

## Done when

Core-0 §2 states which functions contracts may hold, the census reports every contracts function with one consumer package, and it refuses a planted one-side function.

## Evidence

Filled at landing: what ran and where its output is.

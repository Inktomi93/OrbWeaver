---
kind: decision
status: open
updated: 2026-12-09
priority: P2
challenge: B
scores: 2,2,1,1,2
area: contracts
---

# Core-0 states what logic the contracts package may hold, and a check keeps the rest out

## What

Owner asked whether the contracts package has rules and whether it should: "its basically the wild west it seems" (deja:61275a0a-0c69-4e70-a7df-96caa953232b). Core-0 §2 says `packages/contracts` holds "cross-boundary types + zod schemas", yet `packages/contracts/src` exports several hundred functions (`rg '^export (async )?function '`): predicates, parsers and healers, and also resolvers, folds, renderers and window math, most of them in `inference`, `chat` and `rpg`. Recommended ruling: contracts may hold a function only when both sides of the wire must compute it identically (a schema, its parse and heal, a predicate or total table over a wire type); engines, resolution and rendering move to `kit` (pure, shared) or to the package that runs them. Record the ruling in Core-0 §2 and the contracts rule file, sort the existing functions into keep and move, and add a check for the kept forms.

## Why

The law and the package disagree, so nothing decides where a new function goes, and logic in the most-depended-on package couples every consumer to it.

## Done when

Core-0 §2 states which functions contracts may hold, every exported function either fits that statement or has moved, and a check refuses a planted function of a forbidden form.

## Evidence

Filled at landing: what ran and where its output is.

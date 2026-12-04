---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
---

# A ruling says a package-layout gate constrains inference's root modules, and no such gate exists

## What

`docs/adr/0015-every-importable-module-directory-module.md:15` states that the `package-layout` gate permits exactly the two inference root files, `src/index.ts` and `src/deps.ts`, and rejects any additional loose root module. A search for `package-layout` across `docs/`, `tooling/`, `packages/`, `eslint.config.ts` and `.dependency-cruiser.ts` returns that ADR and nothing else: no rule, no test, no script. A new loose module at `packages/inference/src/` imported by `index.ts` therefore satisfies every gate.

## Why

A document that promises a check which does not exist is worse than one that admits the convention is unenforced, because the next author reads the ruling, trusts it, and stops looking. This repo's own rule is that a rule with no check says so.

## Done when

Either the gate exists with a case proving an extra root module is refused, or the ADR states the convention and says plainly that no check enforces it, naming what does catch the consequential case — the door rules in `.dependency-cruiser.ts` and, once 4678 lands, knip reading the entry exports. No document claims a check a search cannot find.

## Evidence

Filled at landing: what ran and where its output is.

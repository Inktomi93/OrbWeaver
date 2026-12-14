---
kind: work
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,2,1,1,2
area: contracts
plan: package-and-domain-layering
---

# A census holds the contracts line: a function stays only when two packages compute it identically

## What

Owner ruling, answering whether the contracts line in Core-0 §2 stands: "Rule it as written" (deja:61275a0a-0c69-4e70-a7df-96caa953232b). The line, now in `docs/law/Core-0-Architecture-and-Structure.md` §2: a wire-meaning form over a contracts type stays at any consumer count; any logic two or more packages must compute identically stays; a domain-free engine moves to kit; a one-side engine, renderer or model prompt text moves to its package. Build the check as a consumer census (extend the unwired `shapes` scan to functions), not a per-form lint, because form does not decide the line. Record the line in `.claude/rules/contracts-and-kit.md` by pointing at Core-0 §2. This census and its lint rule are the only holder of the 5177 and 5178 moves, which are not import edges, so until this lands nothing stops a one-side engine coming back into contracts (5486). Evidence: `reports/code-reviewer/2026-12-09-contracts-package-audit.md`.

## Why

The package grew one-side logic because nothing decided where a function goes; the ruling decides it and the census keeps it decided.

## Done when

The census reports every contracts function with one consumer package and refuses a planted one, and every reported function has moved (5177, 5178) or has moved to its home under the 5179 ruling. A per-file ESLint rule over `packages/contracts` is on at zero with no violation list: an exported function needs readers in two packages, and an engine that names no contracts type belongs in kit. The whole-tree census on main backs the rule, because the census cannot run on a standard CI runner.

## Evidence

Filled at landing: what ran and where its output is.

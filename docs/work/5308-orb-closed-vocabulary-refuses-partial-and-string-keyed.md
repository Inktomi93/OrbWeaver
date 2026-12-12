---
kind: tooling
status: doing
updated: 2026-12-12
priority: P2
challenge: B
scores: 2,1,1,2,2
area: tooling
lane: wt/agent-aaff7c758a8f86769
plan: typed-enforcers
---

# orb/closed-vocabulary refuses partial and string-keyed lookup tables over a closed union

## What

Extend `orb/closed-vocabulary` (not a new rule) to refuse a `Partial<Record<U, V>>` or a `Record<string, V>` lookup table whose keys are read from a closed string union, an `else` or ternary tail that absorbs every remaining member of a union of three or more, and a hand-written `x is T` predicate over such a union that is not built from the union's tuple. `switch-exhaustiveness-check` and `orb/closed-union-dispatch` already judge dispatch; nothing judges lookup tables or predicates. The inference reads found the sites: `CAP_REASONS`, `MODES_OF_TYPE`, `SOLE_METHOD`, the image-embed route branch, the two-way delta check, `isPlainSampler` (bundles 5300, 5301, 5304, 5307); the per-site fixes stay in those bundles.

## Why

A new union member compiles clean and is silently dropped or throws at run time: the inference whole-package review's most common pattern (`reports/code-reviewer/2026-12-11-inference-read-*.md`, deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

Each shape has a rule test red first, the rule runs at zero over `packages/inference` and `packages/contracts`, and every site it finds is fixed rather than suppressed.

## Evidence

Filled at landing: what ran and where its output is.

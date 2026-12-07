---
kind: tooling
status: doing
updated: 2026-12-07
priority: P2
challenge: B
scores: 2,2,1,1,1
area: tooling
lane: wt/agent-a558ca03ddcb84cab
plan: model-facts
---

# Graph false positives from the inference unwired review

## What

Teach the unwired graph seven reads it misses: a literal typed by a mapped type over `keyof R` writes no member of R; a read through a narrowed element of a satisfies-checked const tuple reads the checked type; a constant-keyed member resolves to its literal for the provider-doc match; a zod discriminated-union discriminator is a library read; a restated warning type links to its schema key; a satisfies-checked spread into a library options slot pairs with the library type; a string union that is the key set of a Record intersected with a type holding every member is a key list.

## Why

Verified false positives get a rule fix, not recorded excuses; the 5004 review found each.

## Done when

Each read has a planted-tree case and a negative control in the graph tooling tests, and the whole-tree graph no longer lists the rows.

## Evidence

Filled at landing: what ran and where its output is.

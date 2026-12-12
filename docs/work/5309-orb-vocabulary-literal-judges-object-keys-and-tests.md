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

# orb/vocabulary-literal judges object keys and tests stop copying production strings

## What

Widen `orb/vocabulary-literal` to judge object-literal property keys, which it skips by design today (the router citation keys were spelled in a writer bag and a reader and nothing saw it). Add a repo test that fails when a string literal in `tests/` or `scripts/` equals an exported production string constant, so a test or script imports the constant instead of copying it (loader frame names, the loaded-marker prefix, backoff constants, the not-found text). Sites are in bundles 5304, 5305, 5306 and 5307; their per-site fixes stay there. Value spellings only: shape spellings are 3748's.

## Why

The same value spelled twice drifts on the first edit to one side, and a test copying the value passes after production changes.

## Done when

The widened rule and the repo test each have a red case, both run at zero across the tree, and the inference sites are fixed through one home each.

## Evidence

Filled at landing: what ran and where its output is.

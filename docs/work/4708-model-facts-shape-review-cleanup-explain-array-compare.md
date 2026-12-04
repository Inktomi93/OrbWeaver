---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: model-facts
---

# Model-facts shape review cleanup: explain array compare, guard casts, and comments the code contradicts

## What

Bundle of shape-review residue from `reports/code-reviewer/2026-12-04-model-facts-shapes.md` F5, F6, F7 and F8: explain compares structured arrays by reference in both packages; new `as` casts where `isPlainObject` from `@orb/kit/guards` fits; a comment cites a missing `authoredProviderDefSchema`; the provider-schema contract test header claims a wrong-level feature is refused while it is stripped; structured shapes render raw in the explain view; `fitCountMechanism` and `countMechanism` have no reader.

## Why

Each misreports provenance, hides a narrowing behind a cast, or states a rule the code does not keep.

## Done when

Explain uses deep equality for structured in both packages; the listed casts are replaced by guards; the comments and test header match the code or the code refuses as claimed; shapes render through a label record; the count mechanism has a reader or is folded into the token-count planner item.

## Evidence

Filled at landing: what ran and where its output is.

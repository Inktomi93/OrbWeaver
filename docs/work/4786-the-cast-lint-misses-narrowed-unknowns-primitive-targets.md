---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: model-facts
---

# The cast lint misses narrowed unknowns, primitive targets and brands on non-string types

## What

`orb/no-unsafe-cast` does not treat a narrowed `unknown` (`object`, `{} | null`) or a `Record<string, unknown>` as untyped, does not judge a cast to a primitive, and recognises a brand only by assignability to `Branded<string>`, so a cast that forges a brand on a number or an array (`HistoryFloorSeq`, `ProviderScrubSet`) is never judged against type law 4's mint-only-at-the-seam rule. `@typescript-eslint/no-unsafe-type-assertion` runs on `tests/**` only, so these casts pass in product source. Close the four gaps, with a planted case per gap, and measure what each gap finds across `packages/` before turning it on. Source: the 4785 cast investigation report.

## Why

A cast rule that misses whole shapes of cast lets them in silently everywhere outside the tests.

## Done when

Each gap has a planted case that fails the rule, and the rule's finding count per package is reported with a plan to reach zero.

## Evidence

Filled at landing: what ran and where its output is.

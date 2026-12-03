---
kind: bug
status: doing
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,2,1,2,1
area: inference
lane: capability-shapes
plan: model-facts
---

# The explicit prompt-cache rows name gpt-6.1-sol and stop there

## What

`packages/inference/src/capability/sources/curated/openai.ts`'s `EXPLICIT_CACHE_IDS` names `gpt-(5.6-(luna|sol|terra)|6-(astra|luna|sol)|6.1-sol)`, so a `gpt-6.2-*` id is not stated to take explicit prompt-cache markers even though the generation does. The window and effort rows were widened for the point release; this row was not.

## Why

A model that supports explicit caching without the row pays full price on every repeated prefix, and the omission is invisible because the conservative answer looks like a fact. The pattern is the same defect the window row had, one row over.

## Done when

Every explicit-cache row matches the generation it describes (the point release inherits), with the vendor's cite covering the new id, and a case asserts a `gpt-6.2-*` id resolves the cache markers its generation supports.

## Evidence

Filled at landing: what ran and where its output is.

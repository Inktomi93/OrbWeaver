---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,1,2,2,1
area: inference
plan: model-facts
---

# The inference grouping roster names two of nine areas and no test covers how a directory is classified

## What

`.dependency-cruiser.ts:83` lists `GROUPING_DIRS.inference` as `["backends", "contract"]` against a package reorganised into `backends`, `capability`, `catalog`, `contract`, `funnel`, `registry`, `resolve`, `roles` and `structured`. The other seven fall through the catch-all branch of `moduleShapes` (`.dependency-cruiser.ts:186-200`), and no test covers `GROUPING_DIRS` or `moduleShapes` at all.

## Why

Today the catch-all gives the same answer for a flat directory, so nothing is escaping yet. The defect is that the classification has not been reviewed since the reorganisation and cannot fail when it is wrong, so the next area needing grouping semantics gets flat semantics silently. Only `backends/` has any sibling-isolation rule; the other areas reach each other by relative path with nothing said about whether they may.

## Done when

Every inference area is classified deliberately rather than by fallback, or the catch-all's answer is stated as intended for each; a test pins the classification so a new area cannot land unclassified; and the areas that may not reach each other say so through a rule rather than by convention.

## Evidence

Filled at landing: what ran and where its output is.

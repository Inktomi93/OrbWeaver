---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: D
scores: 0,0,0,1,0
area: docs
plan: model-facts
---

# The model-facts design doc is over its size cap and its law cites use short paths

## What

The doc tooling suite reports `docs/plans/model-facts/design.md` over its size cap and short-path cites in the law detail doc. Move build detail out of the design into `docs/law/inference-model-facts-detail.md` or the items, and root the cites. Source: lane report `reports/lanes/2026-12-04-model-facts-4653-4689-4693.md`.

## Why

A plan over its cap is read in part, which is how a ruling inside it gets missed.

## Done when

The doc check and the citation suite pass for both files.

## Evidence

Filled at landing: what ran and where its output is.

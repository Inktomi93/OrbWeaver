---
kind: work
status: open
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,1,1,2,1
area: inference
plan: model-facts
---

# The capability explainer still calls the total window a limit and omits the maximum input

## What

After the input leaf landed, the explain panel has no `maxInput` fact, and `contextLimitOf` still names the total context window as the limit source. The preset card and the connection editor show the maximum input, but the explainer — the surface a person reads to understand a refusal — does not.

## Why

The explainer is where a user learns why a prompt was refused. A limit named by its total while the fit uses the maximum input reads as a contradiction, and the absent leaf means the number the fit actually used is missing from the explanation.

## Done when

The explainer states the maximum input as its own fact with the same derivation and source the capability carries, and every limit it names for the input fit is the input quantity rather than the total window.

## Evidence

Filled at landing: what ran and where its output is.

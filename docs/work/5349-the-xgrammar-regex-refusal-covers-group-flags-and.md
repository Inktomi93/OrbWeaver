---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: D
scores: 0,1,0,1,0
area: inference
plan: inference-flow
---

# The xgrammar regex refusal covers group flags and states lookahead correctly

## What

`XGRAMMAR_UNSUPPORTED_REGEX` in `packages/contracts/src/inference/wire-subset.ts` misses group flags such as `(?i)`, which xgrammar's `regex_converter.cc` refuses, so such a tool fails loudly at the provider instead of being refused before the call. Its comment also says xgrammar only warns on a lookahead; the JSON-schema pattern path errors on it. Source: `reports/code-reviewer/2026-12-11-rp16-leg3-review.md` P3-1 and P3-2.

## Why

A refusal list that lags the engine sends a doomed request and spends on it.

## Done when

Group flags are refused before spend with a case per form, and the comment states the lookahead behavior of the JSON-schema pattern path.

## Evidence

Filled at landing: what ran and where its output is.

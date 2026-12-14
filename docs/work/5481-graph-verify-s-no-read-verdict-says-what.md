---
kind: tooling
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,0,1,1,1
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# graph-verify's no-read verdict says what find-references proved, not confirmed

## What

Rename the `confirmed` verdict in `tooling/src/unwired/questions/verify.ts` to a name that says find-references found no read, at every reader, with no alias.

## Why

The trial's verdict was renamed to `compile-clean` because `confirmed` reads as safe to remove. graph-verify uses the same word for a narrower fact, a find-references result.

## Done when

No reader of graph-verify's verdicts spells `confirmed`, and the verify suite passes.

## Evidence

Filled at landing: what ran and where its output is.

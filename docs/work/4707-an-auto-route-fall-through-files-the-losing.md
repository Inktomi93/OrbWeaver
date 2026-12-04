---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# An auto route fall-through files the losing route's attempts in the explanation

## What

`packages/inference/src/resolve/resolve-task.ts` folds the first route into the explanation trace, then folds the chosen alternative into the same trace. Fold the first route without the trace and fold only the winner with it. Review: `reports/code-reviewer/2026-12-04-model-facts-shapes.md` F4.

## Why

The explain panel shows the chat route's attempts as tried sources for the Responses route; the commit that introduced the fall-through claims this was fixed.

## Done when

A case compares the explanation of an auto connection that falls through with the same connection pinned to the winning api, and they match.

## Evidence

Filled at landing: what ran and where its output is.

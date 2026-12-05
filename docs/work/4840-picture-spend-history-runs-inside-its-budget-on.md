---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: D
scores: 0,1,0,1,0
area: tests
---

# picture-spend-history runs inside its budget on a loaded box

## What

`tests/server/domain/stats/persistence/picture-spend-history.int.test.ts` timed out against its default budget at load average 25 during the price lane's run. Confirm it on a clean tree, then give it the `slow` tag or find the cost inside it. Source: `reports/lanes/2026-12-05-price-and-usage.md`.

## Why

A timeout under load is a red the next author cannot tell from a real failure.

## Done when

The suite passes alone and under load with its tag or a cheaper setup, and its budget is never raised by hand.

## Evidence

Filled at landing: what ran and where its output is.

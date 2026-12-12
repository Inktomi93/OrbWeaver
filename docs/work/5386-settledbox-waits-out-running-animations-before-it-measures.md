---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: B
scores: 2,1,1,1,1
area: testing
plan: test-foundation
---

# settledBox waits out running animations before it measures

## What

`settledBox` in the browser testkit returns a box while an open transition is still moving the element, so the next click lands on a moving target. `tests/client/features/imagery/components/imagine-options.ct.tsx` case at the size-group check failed alone one run in five with the group 48 pixels above its settled place, and its trace shows the click refused as not stable right after `settledBox` returned. `settleDom` already waits out pending and running finite animations; `settledBox` should wait the same way.

## Why

A measurement taken mid-transition makes every one of its callers flaky under load, and the flake reads as a product bug.

## Done when

`settledBox` waits for pending and running finite animations on the element and its ancestors before measuring, sharing the wait `settleDom` uses; the imagine-options case passes repeated alone; the CT suite passes with every `settledBox` caller.

## Evidence

Filled at landing: what ran and where its output is.

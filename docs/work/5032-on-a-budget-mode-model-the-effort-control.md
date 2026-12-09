---
kind: work
status: open
updated: 2026-12-09
priority: P3
challenge: C
scores: 1,1,1,1,1
area: client
plan: model-facts
---

# On a budget-mode model, the effort control and the readout match the effort sent beside the budget

## What

Opus 4.5 resolves to budget mode (the row in `packages/inference/src/capability/sources/curated/anthropic.ts` that matches `(opus|sonnet)-4[-.]5` overrides the shared adaptive row) and sends an effort beside the budget from `budgetEffortLevels` (low, medium, high). Two defects: the effective-knobs readout shows no effort on a budget turn, because `resolvedEffortOf` returns nothing in budget mode (`packages/inference/src/resolve/effective-knobs.ts`); and the effort control offers the shared row's `effortLevels` up to `max` (`NON_SAMPLER_OFFERS.effort` in `packages/contracts/src/preset/carriage.ts`), so a picked `max` is clamped to `high` on the budget form. Make the readout show the sent effort in budget mode, and make the control offer `budgetEffortLevels` on a budget-mode model.

## Why

A budget turn on Opus 4.5 sends an effort the readout never names, and the control offers a level the turn cannot send.

## Done when

On an Opus 4.5 budget turn the readout shows the sent effort and the control lists low, medium and high only, each proved by a case that fails first (`tests/inference/resolve/effective-knobs.test.ts` and a preset CT).

## Evidence

Filled at landing: what ran and where its output is.

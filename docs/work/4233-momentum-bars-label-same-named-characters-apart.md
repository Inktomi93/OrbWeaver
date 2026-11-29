---
kind: bug
status: open
updated: 2026-11-29
priority: P2
challenge: C
area: stats
plan: unwired-code
---

# Momentum bars label same-named characters apart

## What

momentumBarItems keys bars by name only and drops characterId (`packages/client/src/features/stats/lib/analytics-view-model.ts:209`); disambiguatedNames sits unused beside it.

## Why

Two characters with one name draw one label, so the momentum chart cannot tell them apart; MomentumRow\.characterId is written and never read.

## Done when

The bars label through the character id (via disambiguatedNames), and a test shows two same-named characters with distinct labels.

## Evidence

Filled at landing: what ran and where its output is.

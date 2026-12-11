---
kind: decision
status: open
updated: 2026-12-11
priority: P3
challenge: SS
scores: 1,2,0,0,1
override: SS
area: ui
plan: checked-law
---

# UI-Density-Law §2's step tables read exhaustive while surviving steps sit untabled

## What

The §2.1 radius table misses bubble-sharp/bubble-round/bubble-tail/pill and the §2.2 spacing table misses glyph-gap and density-section-compact; opacity muted-seat/held and leading field/field-dense/code-field survive untabled too (all verified present in `tokens.json`). The doc's own §6 extension table makes "the §2 table" a coupled site, so silence reads as exhaustiveness.

## Why

A coupled-site claim against an incomplete enumeration trains readers to distrust the table — or worse, to think the untabled steps are illegal.

## Done when

Owner rules: add the surviving rows with their legal consumers, or state non-exhaustiveness as an explicit clause. Apply in the same change; §6 must agree with whichever way it rules.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,0,1,1,0
area: inference
plan: model-facts
---

# A thinking budget DeepSeek cannot take is named on the turn

## What

From the DeepSeek RPG probe (4939): a preset's `thinkingBudgetTokens` never reaches the DeepSeek wire, because DeepSeek states no budget field. Check that the drop raises its warning on the turn and the preset readout, and add the warning where it does not.

## Why

A setting the user dialed that silently does nothing breaks the witness rule.

## Done when

A DeepSeek turn with a thinking budget set carries a warning naming the dropped budget, and the readout shows it unmet, each with a case.

## Evidence

Filled at landing: what ran and where its output is.

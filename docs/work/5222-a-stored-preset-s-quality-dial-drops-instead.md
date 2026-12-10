---
kind: work
status: open
updated: 2026-12-10
priority: P2
challenge: C
scores: 1,1,0,1,0
area: contracts
plan: model-facts
---

# A stored preset's quality dial drops instead of folding into effort and temperature

## What

The v8 to v9 preset lift wrote effort and temperature from a stored quality, and a background role reads both fields from its preset (D304), so a deep preset ran every summary at high effort. Owner ruling: drop it for presets; a message variant's recorded params keep the 0061 fold.

## Why

Raised by the two-day review in reports/code-reviewer/ (inference report).

## Done when

The lift drops quality and writes neither field, rolePresetParamsOf on a v8 deep preset gives {}, and D304 states it.

## Evidence

Filled at landing: what ran and where its output is.

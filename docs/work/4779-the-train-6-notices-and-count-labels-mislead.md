---
kind: bug
status: open
updated: 2026-12-05
priority: P2
challenge: C
scores: 1,0,1,1,1
area: client
plan: model-facts
---

# The train-6 notices and count labels mislead: grouped notices drop their facts and two readouts contradict

## What

From `reports/ux-reviewer/2026-12-04-model-facts-train-6.md`: (F1) a grouped turn-drops notice lists only titles, dropping the clamp's windows and the continuation's cause, so every notice title must carry its fact; (F2) two `prefill_continuation_lost` titles are identical though the remedies differ, and the cited distinct-title test is gone; (F3) the Preview card says the history is counted by the tokenizer and also that counts are estimated; (F4) the transcript divider calls a figure measured that includes an estimated system prompt; (F5) clamp and thinking-budget figures print as raw integers; (F6) the clamp title wraps and misnames the knob; (F7) Open Params lands at the top instead of the Max context tokens row; (F8) the continuation copy says route and half-written reply instead of the UI's names; (F9) the explain token-count row hand-copies the row markup; (F10) the divider label wraps on a phone.

## Why

A notice or readout that hides its fact or contradicts another surface misleads the user about what was sent and counted.

## Done when

Every finding is fixed or answered in the report, each with a CT at 390 and desktop, and the distinct-title test exists again.

## Evidence

Filled at landing: what ran and where its output is.

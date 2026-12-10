---
kind: work
status: open
updated: 2026-12-10
priority: P3
challenge: C
scores: 1,1,0,1,0
area: client
plan: model-facts
---

# Client tests from the two-day review pin the copy and behavior they claim

## What

From `reports/code-reviewer/2026-12-10-two-day-client.md`: `connection-editor-staged-facts.ct.tsx` checks hand-typed substrings; `staged-turn-notices.ct.tsx` takes its expected text from `warningNotice`; `preset-readout-turn-warnings.ct.tsx` copies `axisCarriedLines` and never reaches a fallback; the short case in `finished-list.ct.tsx` passes with head-start disabled; `connection-editor-server-type.ct.tsx` uses a literal size instead of the token; the dialog close CT finds the button by a literal instead of `DIALOG_VERBS.close`; `scripts/review-mirror.py` fails on an unstaged deletion of a tracked file; the detection `.catch` in `draft-models-check.tsx` is not stale-gated.

## Why

The review reverted the copy or disabled the feature and these tests stayed green.

## Done when

Each listed test turns red on the break the report planted, expected copy comes from the production constants, review-mirror carries an unstaged deletion, and a refusal for an earlier address cannot mark the current one refused.

## Evidence

Filled at landing: what ran and where its output is.

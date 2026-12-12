---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,0,0,1,1
area: word-lists
---

# Word list names refuse NUL-only text and capped fields share one over-limit message

## What

A Word list name of only NUL passes `wordListNameSchema`'s `min(1)` and then stores as empty once the column strips NUL; strip NUL before the length check or refuse it. `validateProseLengths` in `prose-settings-model.ts` spells its own over-limit refusal without the number; move it to `cappedFieldOverMessage` so every capped field says it one way.

## Why

From the mf10 lane report (deja:bf25abe9-2547-406e-bdac-86038ecedfb0): an empty stored name breaks the library row, and two spellings of one refusal drift.

## Done when

A name of NUL alone is refused, proven by a word-lists test, and one over-limit message spelling remains.

## Evidence

Filled at landing: what ran and where its output is.

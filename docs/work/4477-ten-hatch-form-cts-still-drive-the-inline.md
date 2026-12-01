---
kind: bug
status: doing
updated: 2026-12-01
priority: P1
challenge: B
scores: 1,1,1,2,2
area: tests
lane: hatch-ct-repair
plan: buddy
---

# Ten hatch-form CTs still drive the inline form the popup replaced

## What

`den-hatch-run.ct.tsx`, `den-phone.ct.tsx` and `hatch-prompt.ct.tsx` (plus `hatch-prompt`'s off/on case) fail at HEAD with every lane's source reverted, so this is the popup change's unfinished tail, not a lane's regression: 7 failed / 27 passed across the three files. They reach for folded controls that now live inside the popup (`getByRole("switch", {name: HATCH_SOUL_LABEL})`, `HATCH_SYMMETRIC_FIELD`, `HATCH_PACK_ACTION`) or assert `DEN_HATCH_ACTION` is disabled when that button now only OPENS the popup and the disabled Hatch lives in the popup's footer. `den-console-first.ct.tsx` was repaired this way already; these are the rest. One shared CT helper should drive the popup (open -> More choices when the case needs a folded control -> pick a model -> confirm), and the assertions keep their intent: the popup's own Hatch is the disabled one, not the trigger.

## Why

A red CT set is a red barrier, and these are the tests that would catch the next hatch regression; right now they fail for a reason that hides the thing they prove.

## Done when

The three files pass with the shared helper, each assertion still proving what its header says (including a disabled Hatch when no model is chosen, on the popup's control), no test reaches a folded control without opening it, and `den-console-first.ct.tsx` uses the same helper so there is one way to drive a hatch in a CT.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,1
area: client
plan: inference-flow
---

# Connection editor refusal lines clear on landing and sit at their control

## What

Leftovers from the 5354 recheck in `reports/ux-reviewer/2026-12-12-5354-review.md`: a role row's refusal never clears after a later pick lands, because the role slot and the connections list never report a landing to the guarded save hook (`use-guarded-connection-save.ts`); the background switch's refusal prints at the editor top, not under the switch; the vector width row shows an ungrouped number above a refusal that groups it (`embed-refusal-alert.tsx`).

## Why

A stale refusal on the row's own feedback spot reads as a live failure, and the switch's refusal sits far from the control it names.

## Done when

CTs show a role row's refusal clears when a later pick lands, the switch's refusal renders under the switch, and the width row and its refusal format the number the same way.

## Evidence

Filled at landing: what ran and where its output is.

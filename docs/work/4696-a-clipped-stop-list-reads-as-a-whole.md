---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: B
scores: 1,1,1,2,1
area: client
plan: model-facts
---

# A clipped stop list reads as a whole drop: the notice ignores the warning's partial payload

## What

`packages/client/src/features/chat/lib/warning-notice.ts:405-413` renders a `sampling_knob_dropped` warning without reading its `partial` payload, so clipping six stop sequences to a route's four reads as if the knob were dropped entirely. The funnel now emits one warning carrying what was asked and what was kept, and the client cannot say which.

## Why

The difference between four of six stops honoured and stops ignored is the whole point of naming a clip instead of refusing. A notice that loses it sends the user to fix something that is partly working.

## Done when

The notice states the requested count and the kept count from the payload, a case pins a six-to-four clip to that sentence, and a warning without a payload still reads as it did.

## Evidence

Filled at landing: what ran and where its output is.

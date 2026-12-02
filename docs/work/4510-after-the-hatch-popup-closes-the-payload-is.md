---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: client
lane: den-polish
plan: buddy
---

# After the hatch popup closes, the payload is read at close and focus is left unmanaged

## What

The hatch's chosen payload is read when the popup closes rather than confirmed as the value the hatch submits (`packages/client/src/features/buddy/components/den-hatch.tsx:64`), so a late state change between close and submit is unobservable; and focus after the popup closes, and after an ask is answered, is neither moved nor asserted anywhere.

## Why

The popup is the last thing a person sees before the cocoon plays. A hatch that submits a different payload than the one on screen is a silent wrong pick, and a keyboard user whose focus falls to the document body after the close has lost their place in the Den.

## Done when

The payload the hatch submits is the one the popup showed, read at submit from the confirmed value; focus lands on the hatch surface when the popup closes and on the answered step after an answer, each asserted by a case.

## Evidence

Filled at landing: what ran and where its output is.

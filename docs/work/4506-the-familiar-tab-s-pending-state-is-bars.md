---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: client
lane: den-regressions
plan: buddy
---

# The Familiar tab's pending state is bars again, and its CT still says it names the wait

## What

`41325cef36` put a visible line in the Familiar tab's pending form: `<Text voice="gloss">{DEN_FAMILIAR_LOADING_NAME}</Text>` (`den-context-tabs.tsx:71` at that commit). `dadd11c958` removed it, leaving only `aria-label` on the region (`packages/client/src/features/buddy/components/den-context-tabs.tsx:75-98`). So the tab is a stack of grey bars with a name no sighted user can read.

The case that guards it still claims both regions name the wait in words, but it asserts the role names and one `DEN_LOADING_LINE`, which is the BAND's line (`tests/client/features/buddy/den.ct.tsx:510-517`). It passes with the Familiar tab's words gone.

## Why

This is 4447 itself: a person who just hatched looks for their familiar's name and gets grey bars. A screen-reader user hears a name a sighted user cannot see, which is the loading state lying about what it says.

## Done when

The Familiar tab names its wait in visible words again, and the CT asserts the visible line inside BOTH guarded regions rather than one; removing either line fails the case.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: B
scores: 1,2,1,2,1
area: ui
---

# UI-Theming's 14px phone transcript inset does not compute at HEAD under either reach formula

## What

`UI-Theming-and-Content.md` :53 states a 14px phone transcript inset owned by `avatar-reach.ts`. At HEAD avatar-sm is 24px and the touch floor 44px, so both reach formulas give (44−24)/2 = 10px, and no literal 14 exists in the lib. Statically unresolvable.

## Why

One of the two numbers is wrong and the doc couples the formula to the value; readers trust the stated px.

## Done when

Measure the rendered inset through the `chat-style-skins.ct.tsx` viewport cases, then amend the number or state the formula instead of the value.

## Evidence

Filled at landing: what ran and where its output is.

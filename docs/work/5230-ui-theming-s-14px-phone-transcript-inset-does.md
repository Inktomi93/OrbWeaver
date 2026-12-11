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

Computed from the emitted chain instead of re-pinned: every branch lands at 10px on a phone — physical `max(spacing.tight, (size.touch-target-physical − size.avatar-sm)/2)` = max(4px, 10px); scaling under a coarse pointer `max(spacing.field, (size.touch-target − size.avatar-sm)/2)` = max(6px, 10px), because D62's 28px narrowing sits at fine pointers, not the phone's. No literal 14 exists in the lib, the tokens or the generated theme, and no branch computes to it. The wiring is where the amended sentence says: `message-row-layout`, `transcript-window`, `message-list-surface` and `room-composer-anchor` consume the reach and gap variants through `packages/ui/src/layout/variants.ts` and the message-list variant. The `chat-style-skins.ct.tsx` viewport cases exercise portrait, landscape and short-desktop green; their assertions read bubble fill, corners, shadow and ink rather than row padding, so the law now states the chain over `packages/ui/src/tokens/tokens.json` instead of a frozen px.

---
kind: bug
status: open
updated: 2026-12-13
priority: P2
challenge: C
scores: 1,1,1,1,1
area: ui
---

# Row roving misses focus that enters a reply frame from inside it

## What

A click inside a styled reply frame moves focus into the frame without a sweep: `useRowRoving` in `packages/ui/src/primitives/message-list/row-roving.ts` re-sweeps only on `focusin` and `focusout` in the viewport. While the frame holds focus, its own row's actions and the iframe stay at tabindex -1, so Shift+Tab from the frame skips the row's actions to the row itself and Tab out skips the row's trailing buttons (measured by the Chromium 160 CT lane).

## Why

A keyboard reader who clicked into a reply cannot reach the row's own actions in order.

## Done when

A CT clicks into a frame, presses Shift+Tab and lands on the row's last action before the frame; it fails before the fix.

## Evidence

Filled at landing: what ran and where its output is.

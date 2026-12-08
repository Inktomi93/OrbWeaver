---
kind: bug
status: open
updated: 2026-12-08
priority: P3
challenge: C
scores: 1,0,0,1,1
area: chat
---

# Turn warning notices word clamps as moves and keep one sentence per code

## What

In `packages/client/src/features/chat/lib/warning-notice.ts`, stop counting a clamp as a thing the reply ran without in the grouped title, show the toast's sentence in the side panel instead of the raw internal message, and stop `packages/client/src/forms/editor/bound-fields/select-field.tsx` passing `undefined` to the Base UI select. Evidence: `reports/ux-reviewer/2026-12-08-effort-clamp-and-display.md`, F6 to F8.

## Why

A clamp ran at another value rather than without one, the side panel prints operator prose, and the unset select logs a controlled-state console error.

## Done when

A CT shows a clamped turn's grouped title naming the move, the side panel's sentence matching the toast, and no console error when an unset select gets a value.

## Evidence

Filled at landing: what ran and where its output is.

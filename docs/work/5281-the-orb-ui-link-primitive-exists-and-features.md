---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 2,1,1,1,1
area: ui
plan: cross-surface-consistency
---

# The @orb/ui Link primitive exists and features use it for external addresses

## What

D62 and `orb/no-raw-interactive-intrinsics` tell a feature to use the `@orb/ui` Link primitive for a raw anchor, but no Link primitive exists under `packages/ui/src/primitives/`, so a feature cannot render a real anchor without a suppression. Mint the primitive (a true anchor with href, focus ring, external-link treatment and the address vetting `packages/client/src/components/framed-link-confirm.tsx` applies: one URL parse, http or https only, no credentials), then move the word-list source address off its InlineAction stand-in and onto it.

## Why

The word-list source address landed as an InlineAction that opens a tab, which loses the anchor's context menu and copy-link behaviour; every future external link hits the same gap. Found by the UX fix lane (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

The Link primitive ships with its CT in `tests/ui/primitives/`, the source address renders through it as a real anchor, and an unsafe address renders as text, proven by a CT red first.

## Evidence

Filled at landing: what ran and where its output is.

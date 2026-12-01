---
kind: bug
status: doing
updated: 2026-12-01
priority: P2
challenge: B
scores: 1,1,1,2,1
area: client
lane: den-copy-and-rows
plan: buddy
---

# Quick answers are buttons without the wrap their axis was built for

## What

`packages/client/src/features/buddy/components/den-console.tsx:190-199` renders the offered answers without `wrap`, and the button's base is `nowrap` (`packages/ui/src/primitives/button/core.tsx`) while a `wrap` axis exists for "a choice carrying a model-authored sentence". The contract allows 80-char labels (`packages/contracts/src/buddy/index.ts:524`), so a real model sentence overflows a pane that scrolls vertically only; the two live answers are already ragged (296 vs 330 px, frame `main-2903790-2026-12-01T21-48-49-634Z`).

## Why

The quick answers are how a person steers a build; a choice that clips its own sentence is unusable exactly when the model writes a real one.

## Done when

Every offered answer wraps inside its pane at 390 px and at 1280 px with an 80-char label; a CT mounts the longest allowed label and asserts no overflow.

## Evidence

Filled at landing: what ran and where its output is.

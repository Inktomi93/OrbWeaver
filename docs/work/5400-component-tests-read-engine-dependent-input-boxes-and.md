---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: D
scores: 1,0,0,1,0
area: tests
---

# Component tests read engine-dependent input boxes and a self-derived floor

## What

Chromium 160 made an input's `clientWidth` its content box. `tests/client/features/app-shell/surfaces/app-shell-topbar.ct.tsx` (the 390-px rename check) and `platform-replay-placeholder.suite.ct.tsx` still read `clientWidth`; the second subtracts the padding again, twice on Chromium. The rename-floor case in the topbar CT compares the field to its own computed min-width, which reads 0 and passes when the floor rule is deleted. `tests/client/features/chat/components/chat-style-skins.ct.tsx` expects Chromium's computed spelling `flow-end` for a row declared `flex-end`; Firefox and WebKit may still report `flex-end`, so the case fails on those engines for a serialization reason, not a product one. Compare the row against a reference element declaring the same keyword in the same page, so the case asserts the alignment in whatever spelling the engine computes.

## Why

A case whose measure changes with the browser, or whose expectation comes from its subject, stays green when the product breaks.

## Done when

All three read an engine-independent value: the input boxes from the border box, the rename-floor expectation from the title-floor token through `titleFloor`, and the skin row's alignment against a same-page reference element; each is shown red against a removed floor rule or a broken row role, and the three files pass under `pnpm test:ct:firefox` once added to the Firefox project.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: B
scores: 2,1,2,1,2
area: ui
---

# The UI package moves to tailwind-variants 4

## What

`@orb/ui` depends on `tailwind-variants` 3.3.1, and every component skin is a `tv()` variant. Version 4 is a major release. Read its migration notes, move the skins, and prove the rendered result unchanged.

## Why

Owner ruled the major updates are boarded and land after the model-facts plan closes.

## Done when

`@orb/ui` runs on tailwind-variants 4 with no hand-written class fallback; the UI and client component tests pass; a rendered review shows no visual change.

## Evidence

Filled at landing: what ran and where its output is.

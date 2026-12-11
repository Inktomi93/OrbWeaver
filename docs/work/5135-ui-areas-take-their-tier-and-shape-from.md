---
kind: tooling
status: open
updated: 2026-12-11
priority: P3
challenge: B
scores: 2,1,1,1,2
area: ui
plan: package-and-domain-layering
---

# UI areas take their tier and shape from one table

## What

The UI group list is typed by hand in several dependency-cruiser rules, and `packages/ui/src/art/` sits in none of them, so no rule judges what `art/` imports. Build one UI area table with tier and module shape, generate those rules from it as `INFERENCE_TIERS` does, and add a rule that fails an unlisted directory. Place `art/`; today it imports only `#lib`, kit and react.

## Why

`docs/law/ui-package-design.md` lists `art/` in the package tree, and primitives import it, but no gate places it.

## Done when

The UI rules read the table, an unlisted directory fails `pnpm depcruise`, and `art/` has a tier.

## Evidence

Filled at landing: what ran and where its output is.

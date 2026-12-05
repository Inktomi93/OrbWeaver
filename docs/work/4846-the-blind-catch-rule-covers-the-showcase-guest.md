---
kind: tooling
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,1,1,1
area: plugins
---

# The blind-catch rule covers the showcase guest bundles

## What

Catches in `packages/showcase-plugins/bundles/` (`card-atlas/main.ts`, `keepsake-camera/main.ts`, `oracle-deck/main.ts`, `pocket-arcade/frame.ts`, `scene-chips/main.ts`) answer a constant without reading the error. Fix each, rebuild the emitted bundles, bump each manifest version so `showcase-versions` accepts the change, then add the bundles to the rule's files. Source: `reports/lanes/2026-12-05-lint-and-gate-scope.md`.

## Why

Type law 6 holds authored code, and the guest bundles are authored code we ship.

## Done when

The rule runs on the bundles at zero with a planted blind catch red, and the showcase plugins load at their new versions.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
plan: package-and-domain-layering
---

# Showcase plugin reads and published SDK surface count as uses

## What

Owner ruling: anything a showcase plugin reads, and anything a published SDK reads or exposes, counts as a use. We build those surfaces for plugin makers, so a member can be unused inside the product and still needed. Today the unwired build records reads from `packages/showcase-plugins/bundles/*` as reader-only role sites. `memberBucket` in `tooling/src/unwired/graph/analyse.ts` counts only product roles, so a member that only a bundle reads stays `member-write-only`. brand-flow ranks plugin sources as non-production. The graph counts plugin files as production through `isPluginProduction` in `tooling/src/unwired/plugin-surface.ts`.

## Why

A member that a shipped showcase plugin reads, or that a published SDK keeps ready for plugin makers, is reported as unused or write-only. The two tools also disagree on the same files.

## Done when

Showcase bundle reads count as product reads (`productReader`). Every member the published SDK surface exposes counts as used. brand-flow ranks plugin sources as production. A planted bundle-only read and a planted SDK-only member each produce no unused or write-only row.

## Evidence

Filled at landing: what ran and where its output is.

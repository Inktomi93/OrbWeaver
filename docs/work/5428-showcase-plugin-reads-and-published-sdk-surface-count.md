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

The unwired build now records reads in merged files outside the judged set, such as `packages/showcase-plugins/bundles/*/main.ts`, as reader-only role sites. `memberBucket` in `tooling/src/unwired/graph/analyse.ts` buckets on product roles only. A member that only a showcase bundle reads therefore stays `member-write-only`, with an outside-read note. Two readers disagree on plugin sources: brand-flow ranks them as non-production, and the graph counts plugin files as production through `isPluginProduction` in `tooling/src/unwired/plugin-surface.ts`.

## Why

A member read only by a shipped showcase bundle is reported as write-only, and the two tools give opposite answers on the same files.

## Done when

One recorded ruling says whether showcase bundle reads are product reads. `productReader` and brand-flow's production ranking both follow it, and a planted bundle-only read lands in the bucket the ruling names.

## Evidence

Filled at landing: what ran and where its output is.

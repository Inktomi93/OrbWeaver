---
kind: tooling
status: doing
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
lane: wt/agent-a7d058fb772a52417
plan: package-and-domain-layering
---

# Dependency-cruiser checks domain edges against the tier table

## What

Build rules from `DOMAIN_TIERS` in `tooling/src/floor/shared-facts/domain-tiers.ts`: a domain imports another domain's file in the server ports tier only when it sits above that domain (use) or implements a port that file declares, at any rank; nothing else in another domain is reachable. The census over `packages/server/src/entry/compose` (`tooling/src/unwired/scans/shapes/compose-edges.ts`, run by `pnpm unwired all --lenses=shapes`) lists every op passed between domains with its tier pair. The tier table orders the entities tier internally, with regex and world-info below character and preset, so codec edges inside that tier can be judged. A tier's `enforced` flag turns true only when both the census and `pnpm depcruise` read zero refused edges for it. The server layer rows for `ports/` and the backfill of each landed move's holding rule are 5486, not this item.

## Why

The tier table means nothing until an edge outside it fails the build.

## Done when

`pnpm depcruise` passes on main and refuses a planted upward use edge, the census reports zero edges the table does not allow, and every tier reads `enforced: true`.

## Evidence

Filled at landing: what ran and where its output is.

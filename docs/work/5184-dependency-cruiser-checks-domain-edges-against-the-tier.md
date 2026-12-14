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

Build rules from `DOMAIN_TIERS`: a domain imports another domain's file in the server ports tier only when it sits above that domain (use) or implements a port that file declares; nothing else in another domain is reachable. Add a census over `packages/server/src/entry/compose` that lists every op passed between domains with its tier pair. The tier table orders the entities tier internally, with regex and world-info below character and preset, so codec edges inside that tier can be judged.

Bring the server layer rules up to the ports tier. `SERVER_TIERS` in `tooling/src/floor/shared-facts/placement.ts` ranks ports above infra, but the layer rules in `.dependency-cruiser.ts` predate the ports folder: `foundation-reaches-up-to-nothing`, `infra-below-domain` and `server-primitives-reaches-up-to-nothing` never name `ports`, and `SERVER_TEST_TIERS` omits it. Add `ports` to each.

## Why

The tier table means nothing until an edge outside it fails the build.

## Done when

`pnpm depcruise` passes on main and refuses a planted upward use edge, and the census reports zero edges the table does not allow. A planted import from `infra`, `foundation` or `primitives` into `packages/server/src/ports/` is refused.

## Evidence

Filled at landing: what ran and where its output is.

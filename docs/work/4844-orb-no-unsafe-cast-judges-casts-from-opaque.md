---
kind: tooling
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 2,1,1,1,2
area: tooling
---

# orb/no-unsafe-cast judges casts from opaque carriers in every package

## What

The opaque-carrier half of `orb/no-unsafe-cast` ships behind `UnsafeCastScope.opaqueCarriers`, set off in `tooling/src/eslint/index.ts`, because sites remain in contracts (`packages/contracts/src/preset/index.ts`, `packages/contracts/src/rpg/extraction.ts`, `packages/contracts/src/regex/schemas.ts` and others), server (`packages/server/src/infra/plugin-host/membrane.ts`, the import loader, refinery, observability, settings, workloads) and kit. Before fixing sites, borrow the unwired scanner's rulings, which owner asked for (deja:46c4a72e-b143-4127-90fd-269d7193fc55): its opaque test (`opaqueSlot` in `tooling/src/unwired/graph/flows.ts`: an index signature whose values have members is not opaque), and its stand-in cases, where a cast names the declaration of a value the platform or a library supplies and is not blind (`platformSupplied`, `outsideThis` and `outsideTree` in the same file, `assertedDestination` in `tooling/src/unwired/open-sends.ts`). The scanner reads the native TypeScript 7 AST and the rule reads TypeScript 6's, so give the predicates one home over a node shape both satisfy rather than a second copy. Then fix each remaining site: `isPlainObject` from `@orb/kit/guards` for an object guard cast, the owning schema for the preset and regex lifts, mint rows in `UNSAFE_CAST_HOMES` for the brand tokens, and a ruling on whether a fresh object literal counts. Source: `reports/lanes/2026-12-05-lint-and-gate-scope.md`.

## Why

Type law 1: parse at the boundary; a guard's `object` holds no more than `unknown`, and a rule left off with known sites is a waiver.

## Done when

The `opaqueCarriers` switch and option are gone, the check is always on, and every package lints at zero with a planted site red; the rule and the unwired scanner read their opaque and stand-in predicates from one module, and a planted platform-supplied stand-in stays green in both.

## Evidence

Filled at landing: what ran and where its output is.

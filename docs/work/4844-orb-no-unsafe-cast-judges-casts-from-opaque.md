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

The opaque-carrier half of `orb/no-unsafe-cast` ships behind `UnsafeCastScope.opaqueCarriers`, set off in `tooling/src/eslint/index.ts`, because sites remain in contracts (`packages/contracts/src/preset/index.ts`, `packages/contracts/src/rpg/extraction.ts`, `packages/contracts/src/regex/schemas.ts` and others), server (`packages/server/src/infra/plugin-host/membrane.ts`, the import loader, refinery, observability, settings, workloads) and kit. Fix each: `isPlainObject` from `@orb/kit/guards` for an object guard cast, the owning schema for the preset and regex lifts, mint rows in `UNSAFE_CAST_HOMES` for the brand tokens, and a ruling on whether a fresh object literal counts. Source: `reports/lanes/2026-12-05-lint-and-gate-scope.md`.

## Why

Type law 1: parse at the boundary; a guard's `object` holds no more than `unknown`, and a rule left off with known sites is a waiver.

## Done when

The `opaqueCarriers` switch and option are gone, the check is always on, and every package lints at zero with a planted site red.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: A
scores: 3,2,2,1,2
area: tooling
plan: package-and-domain-layering
---

# dependency-cruiser holds the bare import edges that ESLint rows restate, and the ESLint rows go

## What

Owner asked what the ESLint rules do that the dependency cake can use (deja:97933d8c-900f-4f62-977c-25fff656bf66). Move the ESLint rows that refuse a bare import edge into `.dependency-cruiser.ts` and delete the rows: the D333 analysis-tool block on `tooling/src/eslint/`, the `secure-headers` row of `SERVER_IMPORT_HOMES`, `orb/sheet-via-composite`, `orb/config-host-no-feature-import` (scoped to all of `features/config/`), the verbs source selector of `orb/turn-identity-principal`, `orb/ui-variants-barrel-private`, and the package half of `orb/no-raw-egress` with `axios`, `got` and `ky` added. Extend `domain-no-host-io` to `packages/inference/src/` and `packages/workbench/src/`. `orb/ui-variants-barrel-private` never fires because its selector misses the `.ts` suffix, so `packages/ui/src/primitives/badge/index.ts` re-exports `STATUS_PILL_VARIANT` and three client files read it; fix those reads. Rules and measurements: `reports/lanes/cbcake-dependency-cake.md` section F in the cake lane worktree, and its candidate config.

## Why

One checker owns each edge, and the dependency rule sees every specifier spelling and type edge a selector misses.

## Done when

Each listed rule is in `.dependency-cruiser.ts`, on at zero, and refuses a planted edge; each listed ESLint row is gone; no client file reads a ui variants module.

## Evidence

Filled at landing: what ran and where its output is.

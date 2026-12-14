---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,2,1,2
area: tooling
plan: unwired-code
---

# The typecheck worlds come from one list, the root tsconfig references

## What

Owner: our tools each do their own thing for the world program and the TypeScript runner (deja:97933d8c-900f-4f62-977c-25fff656bf66). Make the root `tsconfig.json` references the one list of typecheck worlds, with named subsets (package, plugin author, test, router, codemods) in one shared-facts module. Derive from it the default list in `scripts/typecheck.ts`, `packageWorlds` and `mergedWorlds` in `tooling/src/unwired/engine/worlds.ts`, `brandFlowWorlds`, `TEST_WORLDS`, the plugin author runtimes in `eslint.config.ts`, the author tsconfig list in `knip.ts`, and the mutation run's world set. Compare each reader case by case before folding (`.claude/rules/tooling.md`), and settle the router and codemods worlds first. The codemods world stays its own program, because its scripts run in the codemod CLI's sandbox with `module: preserve` and the `codemod` types. Read workspace members from 5489's workspace reader, never a `packages/*` glob. Evidence: `reports/scout/2026-12-14-sf4-worlds-runner.md`.

## Why

The world list is hand-written in many places with nothing tying them together, so a new tsconfig silently misses some tools. A mutation run refuses any file outside the package worlds, and the ports census sees only package worlds.

## Done when

One module holds the world list read from the root references, every reader named above derives from it, a test fails when a tracked tsconfig is in no subset, and a mutation run accepts a tooling file.

## Evidence

Filled at landing: what ran and where its output is.

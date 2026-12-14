---
kind: tooling
status: open
updated: 2026-12-14
priority: P3
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: unwired-tool
---

# Every tool opens a TypeScript program through one opener per compiler

## What

Move `tooling/src/mutation-checker/lib/mutant-world.ts` onto `startAPI` in `tooling/src/unwired/engine/native.ts` and `WorldConfigs` in `tooling/src/unwired/engine/worlds.ts`, passing its checker option overrides as a config-text transform, instead of opening `new API` and reading the config itself. Point the TypeScript 6 config readers in `tests/tooling/_typescript-program.ts` and the eslint test copies at `loadWorld` in `tooling/src/floor/testing/test-worlds.ts`. Leave tests that build virtual sources alone. Evidence: `reports/scout/2026-12-14-sf4-worlds-runner.md`.

## Why

Each private opener reads config and options its own way, so worlds can typecheck differently per tool.

## Done when

No module under `tooling/src` calls `new API` outside `native.ts`, the tsconfig-based TypeScript 6 test programs open through `loadWorld`, and the mutation and eslint suites pass.

## Evidence

Filled at landing: what ran and where its output is.

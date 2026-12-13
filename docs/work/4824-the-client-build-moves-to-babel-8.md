---
kind: tooling
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 2,1,2,1,1
area: client
plan: major-dep-upgrades
---

# The client build moves to Babel 8

## What

`@orb/client` runs the React Compiler as a `@rolldown/plugin-babel` preset on `@babel/core` 7, held by the catalog entry in `pnpm-workspace.yaml` (commit `86c03ce51e`). Under Babel 8, `babel-plugin-react-compiler` 1.0.0 skips every component with a destructured default parameter and emits nothing for it, so those components lose memoization with no error: Babel 8 dropped `AssignmentPattern` from the `LVal` alias and two compiler guards assert `isLVal`. The upstream fix is react/react pull 36956, open and unmerged; `tests/client/react-compiler-contract.test.ts` is red on Babel 8 and green on 7, and Dependabot's Babel 8 update fails it in CI. Babel 8 also ships its own types, so the `@types/babel__core` and `@types/babel__traverse` pins and the tooling that reads their shapes move with it. When a compiler release carries the fix, move `@babel/core` to 8 with `@rolldown/plugin-babel` and drop the replaced type packages.

## Why

Owner ruled the major updates are boarded and land after the model-facts plan closes.

## Done when

A released `babel-plugin-react-compiler` compiles a destructured-default component under Babel 8; `@babel/core` and `@rolldown/plugin-babel` sit on that line; the replaced `@types/babel__*` pins are removed; `tests/client/react-compiler-contract.test.ts`, typecheck, the tooling tests that use Babel, the client component tests and the production build pass.

## Evidence

Filled at landing: what ran and where its output is.

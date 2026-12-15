---
kind: bug
status: open
updated: 2026-12-15
priority: P1
challenge: C
scores: 1,1,1,0,0
area: tooling
---

# The export-dispositions codemod typechecks: a kept row never reaches the order it cannot carry

## What

`pnpm typecheck` fails on main in `tooling/src/codemods/apply-export-dispositions/scripts/dispositions.ts`: the callback that orders a row's edit passes `row.disposition` as the order's `action`, whose type takes `delete`, `drop-export` and `unexport`, while the row's type also holds `keep`. The early return for a kept row sits outside that callback, so the narrowing does not reach it. Narrow inside the callback, or filter kept rows before it, so the order's type needs no widening.

## Why

A red typecheck on main fails pre-push for every push, whatever the push holds.

## Done when

`pnpm typecheck` passes on main, and the codemod's cross-file fixtures under `tooling/src/codemods/apply-export-dispositions/tests-crossfile/` pass unchanged through `tests/tooling/codemods/fixtures.suite.repo.int.test.ts`.

## Evidence

Filled at landing: what ran and where its output is.

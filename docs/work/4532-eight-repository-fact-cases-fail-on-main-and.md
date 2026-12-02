---
kind: bug
status: doing
updated: 2026-12-02
priority: P1
challenge: A
scores: 2,2,2,2,1
area: tooling
lane: repo-facts
plan: buddy
---

# Eight repository-fact cases fail on main, and the pre-push hook runs them

## What

The barrier (the nine checks `lefthook.yml` runs before a push) is red on `pnpm test:tools`: `tests/tooling/ui-facts/recipe-erasure.test.ts` fails three cases (an erasure declared for a table, a table applied through a `.ts` helper, a loose door over a declared table), `tests/tooling/doc/ops/check.int.test.ts` fails "the real repository's governed docs are clean", `tests/tooling/doc/comment-path-citations.repo.int.test.ts` fails on a path a comment or law document names that is not tracked, and `tests/tooling/unwired/ledger-covers-exit.repo.int.test.ts` fails three cases.

Every one is a repository fact the day's work invalidated — a renamed path, an undeclared erasure, a stale ledger row — rather than a product defect.

## Why

`pnpm test:tools` is a pre-push check, so the owner's push stops here. A stale citation in a comment is also a lie the next author reads as law.

## Done when

All eight cases pass on main with the citations and declarations corrected at their source; no case is weakened, and any table or erasure the day genuinely added is declared rather than exempted.

## Evidence

Filled at landing: what ran and where its output is.

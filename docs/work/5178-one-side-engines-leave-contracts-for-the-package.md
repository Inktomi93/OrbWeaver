---
kind: work
status: doing
updated: 2026-12-14
priority: P2
challenge: B
scores: 3,1,1,1,2
area: contracts
lane: wt/agent-a0f8798cfe95573db
plan: package-and-domain-layering
---

# One-side engines leave contracts for the package that runs them

## What

Move the one-side functions the contracts audit lists (client, inference less the law-ruled ones, server single-domain rows outside rpg) to their consumer package by codemod, starting with those no contracts file uses. Evidence: `reports/code-reviewer/2026-12-09-contracts-package-audit.md`, F1, and its per-function list `reports/code-reviewer/2026-12-09-contracts-package-audit-data/cr-c-areas.txt`, rebuilt by `cr-consumers.py` beside it. Both are local reports, not tracked: rerun the census if they are missing. The multi-domain server rows wait for the shared-server-logic ruling (5179).

## Why

Logic one package runs couples every other contracts consumer to it.

## Done when

Each listed function sits in its consumer package or has moved to its home under the 5179 ruling, and the moved suites pass.

## Evidence

Filled at landing: what ran and where its output is.

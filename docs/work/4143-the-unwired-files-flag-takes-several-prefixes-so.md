---
kind: tooling
status: open
updated: 2026-11-28
priority: P3
challenge: C
area: tooling
plan: unwired-code
---

# The unwired --files flag takes several prefixes so a member and its reader walk together

## What

pnpm unwired graph --files takes one prefix, and --why sees only members declared inside it, so a lane cannot follow a contracts member to its server or client reader without a whole-tree run.

## Why

Lanes are refused whole-tree runs, so a cross-package member cannot be settled inside a lane.

## Done when

\--files accepts a comma list of prefixes, the build walks their union, a test proves a contracts member resolves to its server reader under a two-prefix scope, and the scoped stale rule applies to the union.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: open
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
plan: unwired-code
---

# graph-sites shows every file's read site for a pair handed on by two files of one class

## What

When two files of one file class hand on the same pair, the unwired build claims the pair once per class, so only the first file keeps its role sites, why chain, build reads and earliest place. The second file's read site is lost. Per-file claims fix it but roughly doubled the walk at 64 copies.

## Why

graph-sites hides a real read site, so a reader auditing a pair sees one file where two read it.

## Done when

graph-sites lists both files' read sites for a pair handed on by two files of one class, with a red-first case in the unwired suite, and the 64-copy walk cost stays within the `lens-cost` bounds.

## Evidence

Filled at landing: what ran and where its output is.

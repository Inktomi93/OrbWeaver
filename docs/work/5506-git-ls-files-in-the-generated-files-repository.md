---
kind: bug
status: open
updated: 2026-12-14
priority: P2
challenge: D
scores: 1,1,0,0,0
area: tooling
plan: unwired-tool
---

# git ls-files in the generated-files repository suite overflows its spawn buffer

## What

Both cases in `tests/tooling/floor/paths/generated-file.repo.int.test.ts` fail with `git ls-files failed (ENOBUFS)` from `execGit` in `tooling/src/floor/git/git.ts`, because the listing outgrows the spawn buffer (deja:97933d8c-900f-4f62-977c-25fff656bf66). Stream the listing or size the buffer from the output, and let every caller of `execGit` take output of any size.

## Why

A repository suite that fails on tree size reads red on a clean tree and teaches lanes to ignore it.

## Done when

The suite passes on the real tree, and a case with output past the old buffer reads it whole.

## Evidence

Filled at landing: what ran and where its output is.

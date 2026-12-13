---
kind: tooling
status: open
updated: 2026-12-13
challenge: C
scores: 1,1,1,1,1
area: tooling
---

# The generated-files hook accepts outputs that regenerate unchanged

## What

`tooling/src/generated-files` refuses a staged generator source without its outputs even when the outputs regenerate byte-identical, and refuses merge commits that inherit such a source.

## Why

A type-only change to `scripts/generate-unicode-handle-key.ts` blocked every lane merge of the typed-enforcers branch and forced a hook exclusion.

## Done when

A staged generator whose rerun output is unchanged commits, a merge inheriting it commits, and a stale output is still refused; tests for each.

## Evidence

Filled at landing: what ran and where its output is.

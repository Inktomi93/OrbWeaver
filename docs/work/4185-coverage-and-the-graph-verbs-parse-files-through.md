---
kind: tooling
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: tooling
lane: claude-b
plan: unwired-code
---

# Coverage and the graph verbs parse --files through one shared option

## What

pnpm unwired coverage parses --files itself with a single-prefix startsWith (underFilesPrefix in tooling/src/unwired/coverage-merge.ts, FLAG and SINGLE_FLAGS in tooling/src/unwired/coverage.ts) because run.ts, which owns the graph verbs' comma-list parser, imports coverage.ts.

## Why

One flag read two ways drifts: a comma list works on the graph verbs and silently narrows wrong on coverage.

## Done when

The --files parser lives in its own module both run.ts and coverage.ts import, coverage takes the same comma list, and a test runs coverage over two prefixes.

## Evidence

Filled at landing: what ran and where its output is.

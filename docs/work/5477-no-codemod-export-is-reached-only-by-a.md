---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
blocked: on 5472
plan: test-foundation
---

# No codemod export is reached only by a test

## What

68 knip:tools rows under tooling/src/codemods at d175e26040 (no depcruise:tools edges). Each is a script export only a suite reads: drive the codemod through its workflow or the jssg test, or delete the export.

## Why

Spine-Testing §9 tooling scope (5469).

## Done when

`pnpm knip:tools` reports no row under tooling/src/codemods; `codemod jssg test` and the codemod suites pass.

## Evidence

Filled at landing: what ran and where its output is.

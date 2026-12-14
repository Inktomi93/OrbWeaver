---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: test-foundation
---

# No floor export is reached only by a test

## What

97 knip:tools rows under tooling/src/floor at d175e26040. The floor stays importable by suites (depcruise:tools leaves it open), but an export no tool or script runs is a test-only door: wire its intended reader or delete it.

## Why

Spine-Testing §9 tooling scope (5469).

## Done when

`pnpm knip:tools` reports no row under tooling/src/floor; the floor suites pass.

## Evidence

Filled at landing: what ran and where its output is.

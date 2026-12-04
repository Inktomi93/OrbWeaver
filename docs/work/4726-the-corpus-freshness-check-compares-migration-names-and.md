---
kind: bug
status: open
updated: 2026-12-04
priority: P2
challenge: C
scores: 1,0,1,1,1
area: testing
---

# The corpus freshness check compares migration names and schema, not migration hashes

## What

`tests/support/node/corpus-fixture-freshness.int.test.ts` passes when a shipped migration's bytes changed after the corpus was captured, because it compares names and schema only. Boot then refuses the corpus with `boot_migration_diverged` in every suite that loads it. Compare the recorded hash of each applied migration with the shipped file's hash. Source: `reports/code-reviewer/2026-12-04-model-facts-fix-train.md`.

## Why

An edited migration left every corpus-booting suite refusing to start while the one check meant to report a stale capture stayed green.

## Done when

The freshness check fails naming the migration when a shipped migration's hash differs from the corpus record, with a planted edit as its control.

## Evidence

Filled at landing: what ran and where its output is.

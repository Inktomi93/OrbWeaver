---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tests
lane: mutation-sweeps
plan: buddy
---

# history.int.test.ts asserts run-workbench.ts's commit message but does not @subject the file

## What

Add // @subject packages/server/src/domain/buddy/verbs/run-workbench.ts to tests/server/domain/buddy/verbs/history.int.test.ts.

## Why

The survivor at packages/server/src/domain/buddy/verbs/run-workbench.ts:51:28 (RUN_COMMIT_MESSAGE) is already killed by history.int.test.ts:79, but the file's own-suite scope excludes that suite, so the mutation score understates the tests.

## Done when

A --tests run over the file's @subject suites includes history.int.test.ts and kills 51:28.

## Evidence

Filled at landing: what ran and where its output is.

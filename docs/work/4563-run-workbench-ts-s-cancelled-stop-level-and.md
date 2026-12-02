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

# run-workbench.ts's cancelled-stop level and host-fault log are unasserted

## What

Add a cancelled run at logLevel: "info" asserting the info line, and a host command that faults asserting logFault's error record. Survivor sites: packages/server/src/domain/buddy/verbs/run-workbench.ts:101:7, 146:15.

## Why

The only stop-log case runs a heap stop at logLevel: "warn" (run-workbench.int.test.ts:180-198); a cancelled run's info-level line and a host fault reaching the buddy's logger are both unobserved.

## Done when

Both listed mutants are killed.

## Evidence

Filled at landing: what ran and where its output is.

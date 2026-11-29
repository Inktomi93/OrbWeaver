---
kind: work
status: open
updated: 2026-11-29
priority: P3
challenge: B
area: server
plan: unwired-code
---

# Server members the unwired graph proved unread: compaction coverage, swipes, local plugin log, workload admission, assembly stage rows

## What

Remove currentCoverage from preTurnCompactionPlan's return, swipes from deriveExtra, createLocalPluginHost.readLog, admissionSystem from WorkloadClaim and markStarted, the row shapes on SHAPE's stage snapshots (`shape.ts:168`, `trace.ts:20`) that the trace reads only as lengths, and the unread `{ role; content }` union member of preSquashRowFacts and traceDeliveredRows.

## Why

Each is written or declared and read by nothing in the product, verified with codegraph callers and ast-grep by the claude-b lane and spot-checked in review.

## Done when

Each member is gone or has a production reader, the owning suites (compaction, stats rollups, plugin log, workloads, assembly trace) pass, and the rows leave a server-scoped unwired run.

## Evidence

Filled at landing: what ran and where its output is.

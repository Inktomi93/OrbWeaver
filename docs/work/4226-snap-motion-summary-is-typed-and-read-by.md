---
kind: work
status: open
updated: 2026-11-28
priority: P3
challenge: C
area: tooling
plan: unwired-code
---

# Snap motion summary is typed and read by field

## What

motionSummary cls, loafs, nonVirtualizedCls, observedCls and worstBlocking (packages/client/src/lib/agent-bridge-summary.ts) ride a whole snap() dump typed Record\<string, unknown> (agent-bridge-contract.ts) that `tooling/src/snap/ops/arms/perf.ts` prints whole.

## Why

An untyped dump hides which members anyone reads.

## Done when

snap() declares its summary type, the perf report reads the members it shows by name, and unread members go.

## Evidence

Filled at landing: what ran and where its output is.

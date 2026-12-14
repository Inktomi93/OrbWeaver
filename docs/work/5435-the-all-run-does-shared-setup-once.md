---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a5c59b312143b0ec1
plan: unwired-code
---

# The all run does shared setup once

## What

From the unwired full read (g1, g6): `pnpm unwired all` repeats `staleCovers`, `runStart`, the dirty hash, the ledger read and `openItems` once per scan; ledger covers re-parse; `readPlugins` skips the manifest; the CLI sets nice 10 that the compiler inherits; production spelling, world enumeration, `siteKey`, `requestKey` and `projectMembership` each repeat work in `tooling/src/unwired/run.ts` and its helpers.

## Why

Per-scan setup multiplies by the scan count on every run.

## Done when

Each named step runs once per run, the compiler priority is a recorded choice, and rows and stored runs are unchanged.

## Evidence

Filled at landing: what ran and where its output is.

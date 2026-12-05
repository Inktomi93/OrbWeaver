---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,0,1,1
area: server
plan: model-facts
---

# No composed chat turn shows the pinned-route Auto offer reaching the client

## What

The 4641 offer is built from contracts key to client InlineAction, but no case drives a real `chat.generate` turn on a pinned route that cannot compose and asserts `autoRoute` on the emitted failure (`error-mapping.ts`). Add that case through the composed root. Source: `reports/code-reviewer/2026-12-05-model-facts-swap-commit-1.md` F4.

## Why

The step from the server's refusal to the wire is the one seam no test reads, so a dropped field ships green.

## Done when

A composed chat turn on a pinned route that cannot compose emits a failure carrying the Auto offer, red when the producer drops it.

## Evidence

Filled at landing: what ran and where its output is.

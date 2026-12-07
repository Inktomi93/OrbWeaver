---
kind: tooling
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
lane: wt/agent-a558ca03ddcb84cab
plan: model-facts
---

# The unwired judge and whole-tree runs write ledger lines in one key order

## What

Make `pnpm unwired judge` and the whole-tree runs serialize `lastSeen` with the same key order.

## Why

The two writers disagree, so every judge or run rewrites about a thousand ledger lines with no change and invites merge conflicts.

## Done when

A judge after a whole-tree run changes only the judged lines, covered by a tooling test.

## Evidence

Filled at landing: what ran and where its output is.

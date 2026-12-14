---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tooling
lane: wt/agent-a3320e80833efcaef
plan: unwired-code
---

# Flow walk node and round cost

## What

From the unwired full read (g2): `deepMembers` BFS, `isUnder`, `#libraryCalls` findIndex, `#recordSinks`, `#pairKey` and `#memberPairs` keys in `tooling/src/unwired/engine/flows.ts`, plus interleaving `link` across a chunk.

## Why

These are the remaining per-node costs in the flow walk after the chunked build.

## Done when

Each named site is fixed or refused with evidence, `link` interleaves across a chunk with per-class claims kept deterministic, and rows are unchanged on the parity tree.

## Evidence

Filled at landing: what ran and where its output is.

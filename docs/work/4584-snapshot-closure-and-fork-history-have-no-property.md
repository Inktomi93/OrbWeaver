---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,2,2,2
area: tests
lane: properties
plan: buddy
---

# Snapshot closure and fork history have no property over arbitrary graphs

## What

`snapshotClosure(graph, roots)` and `forkHistory(graph, headId)` are pure over a snapshot graph, and their cases use hand-built graphs. Nothing proves closure is idempotent, that a fork's history is a prefix of its head's closure, or that a graph with a cycle is refused rather than looping.

## Why

A fork or closure built from an arbitrary graph is where a cycle, a dangling parent or a root outside the graph turns into a hang or a silent truncation; the hand-built graphs only contain the shapes their author thought of.

## Done when

Properties over arbitrary graphs assert closure idempotence, fork-history prefix, and refusal (not a hang) on a planted cycle.

## Evidence

Filled at landing: what ran and where its output is.

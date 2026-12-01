---
kind: bug
status: doing
updated: 2026-12-01
priority: P2
challenge: A
scores: 2,2,2,2,2
area: server
lane: buddy-wounds
plan: buddy
---

# A stream frame wakes every sleeping workload lane once per token

## What

`packages/server/src/domain/workloads/engine/progress-bus.ts:32-40` skips the replay ring for the live-only `stream` member but still publishes it on the channel `wake` listens to (`:48`), and `workloads-worker.ts:170` wakes every sleeping lane on any event. A build generating text therefore runs a queue select in every lane per token. Skip `stream` in `wake` or publish it on a channel `wake` does not listen to, and correct the worker header (`:23-25`, `:164`) which says wake fires only on started, progress and terminal. No test covers it.

## Why

A per-token wake turns the streaming feature into a scheduling storm on a box already running the engine.

## Done when

A `stream` frame reaches subscribers without waking an idle lane; a test publishes a stream frame with a sleeping lane and proves no wake, and one with `progress` proves the wake still fires.

## Evidence

Filled at landing: what ran and where its output is.

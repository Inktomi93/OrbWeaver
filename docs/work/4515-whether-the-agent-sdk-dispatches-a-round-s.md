---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: server
lane: loop-polish
plan: buddy
---

# Whether the Agent SDK dispatches a round's calls one at a time is unproven

## What

The loop holds one `pendingAsk` slot (`verbs/agent-tools.ts:113`) and appends `backendCalls` without a lock, so the ask model (D370) assumes a round's calls run one at a time in the order the model wrote them. The turn-engine audit could not prove the SDK's dispatch is serial, and no test drives it.

## Why

If a future SDK version runs a round's tool calls concurrently, an ask could be orphaned and the round's entries interleave — the exact order guarantee the ask's await depends on, broken silently by an upgrade.

## Done when

A case, or a documented SDK fact pinned by a test, establishes the dispatch order; if it can be concurrent, the loop serializes a round's calls itself instead of relying on the SDK's behaviour.

## Evidence

Filled at landing: what ran and where its output is.

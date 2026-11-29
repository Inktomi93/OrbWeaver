---
kind: work
status: doing
updated: 2026-11-29
priority: P3
challenge: B
area: chat
lane: wt/agent-af28ea34a72292b0f
plan: test-foundation
---

# Assembly trace tests assert stage counts, squash merges and delivered row kinds

## What

Add assertions on the assembly trace's `stageCounts` and `squashMerges` and on each delivered row's `kind` (`packages/server/src/domain/chat/assembly/shape.ts`).

## Why

Review swapped squashed and named stage counts and dropped kind together, and every test that reaches the trace stayed green, so the trace a user debugs a prompt with is unproven.

## Done when

Swapping two stage counts or dropping a delivered row's kind in `shape.ts` turns a trace test red.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: doing
updated: 2026-11-30
priority: P2
challenge: A
area: buddy
lane: cb-ui-a
plan: buddy
---

# The buddy's own settings show its memories, switch, permissions, context size and delete

## What

Build a buddy settings surface composed from `@orb/ui`: the memory list with keep and forget and the memory switch (`listMemories`, `keepMemory`, `forgetMemory`, `setMemoryOn`) per the design's stage three, the per-user switch (`setOn`), the context size (`setContextSize`), deleting a session (`deleteSession`) and the buddy (`delete`) each behind a confirm, and the grants editor (`setGrants`) here and in the hatch form with the test-run consent line.

## Why

Each of these doors is built and tested on the server and no client calls it, so a user cannot see or forget a memory, change the buddy's grants, or delete it.

## Done when

Each control calls its door, and a CT drives each one through the real Den over the harness.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: doing
updated: 2026-12-02
priority: P2
challenge: A
scores: 2,2,2,2,2
area: server
lane: buddy-data-fixes
plan: buddy
---

# The draft lock's metered side turn is never charged

## What

`packages/server/src/domain/buddy/verbs/hatch-run.ts:183-205` drops `answer.usage` from the lock draft and never charges it, while `substrate/side-turn.ts:25-30` says the caller charges and every sibling does (`hatch.ts:122`, `react.ts:43`, `chat.ts:161`, `memory.ts:111`, `loop.ts:310,697`). The money cap therefore never sees a metered lock call.

## Why

A metered call the cap cannot see is spend the workspace believes it still has; the next turn is admitted against a budget that is already gone. Same class as 4514's aborted soul retry.

## Done when

Every side turn that reports usage is charged by its caller, the lock draft included; a case runs a metered lock draft and asserts the spend ledger holds its usage.

## Evidence

Filled at landing: what ran and where its output is.

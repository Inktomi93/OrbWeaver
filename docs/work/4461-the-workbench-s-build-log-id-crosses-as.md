---
kind: work
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 1,1,1,1,2
area: server
plan: buddy
---

# The workbench's build-log id crosses as a plain string and the loop re-brands it

## What

`packages/server/src/domain/buddy/verbs/run-workbench.ts:147` re-brands the recorder's own id (`buildLogId.parse(answer.logId)`) because `@orb/workbench` types a run answer's `logId` as a plain string even though it already declares `contracts` and `kit` as dependencies. Brand the field where it is typed — `BuddyBuildLogId` in the workbench contract — so the boundary carries the brand and the parse goes away; keep a parse only where an untyped caller can still reach it.

## Why

A re-brand of our own id is a tell that a shape lost its type on the way out; the brand is the thing that stops a log id and a build id being swapped.

## Done when

`@orb/workbench`'s answer type carries the branded id, `run-workbench.ts` reads it without re-parsing, and a test-d or unit case proves a plain string no longer satisfies the field; the workbench suite passes.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: doing
updated: 2026-12-01
priority: P3
challenge: B
scores: 1,1,1,2,2
area: server
lane: buddy-wounds
plan: buddy
---

# The loop writes the same step report twice with two numberings

## What

`packages/server/src/domain/buddy/verbs/loop.ts:716-721` and `:909-914` write the same record through `buildResult` and `run.report` twice, and the message numbering differs — the opening report says step N+1, later ones say the landed count, so step 1 reports as "step 1" while running and again once landed (the new test pins `["step 1","step 1","step 1","step 2"]`). One helper, one meaning.

## Why

Two writers for one report is how a progress line and its stored entry disagree, which is the class of bug 4426 was filed for.

## Done when

One helper writes the report once per state change and the message numbering has one meaning the test pins without a duplicated step.

## Evidence

Filled at landing: what ran and where its output is.

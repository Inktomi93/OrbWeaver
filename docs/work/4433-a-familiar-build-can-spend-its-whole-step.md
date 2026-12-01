---
kind: bug
status: open
updated: 2026-12-01
priority: P1
challenge: A
scores: 2,2,1,3,1
area: buddy
plan: buddy
---

# A familiar build can spend its whole step budget reading skills and never write a file

## What

On the local engine a standalone game request ended `step-limit` with no proposal: the transcript is repeated `cat /skills/...`, `logs ...` calls and post-compaction restatements, and no `write` or `edit`. Each compaction drops the skill text, so the next step re-reads it; the compression's `[same output as the previous run]` marker sends the model back for the full text, and the loop never reaches the write. Find the loop: keep what was already read in the sent state, nudge a write after a run of read-only steps, or both, and prove a weak local model reaches a proposal.

## Why

A user on a local model gets nothing after a full build, and streaming the console makes the read loop visible without fixing it.

## Done when

A live run of the same request on the local engine reaches a proposal without exhausting the step budget, and a scripted or CT case proves the write nudge fires after a run of read-only steps.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: doing
updated: 2026-12-01
priority: P1
challenge: A
scores: 2,2,2,2,2
area: client
lane: den-copy-and-rows
plan: buddy
---

# An ask row never finishes, so the console says WORKING forever

## What

`packages/client/src/features/buddy/lib/den-transcript.ts:364-370` returns before `finishCall` (:332), so an `ask_user` call keeps `ended: null` and `closeRun` (:319) leaves the run live. A live stage shows "Running ask_user… WORKING" 100 s after the answer, while the list already says "Waiting for your answer" (snap stage frame `main-2930331-2026-12-01T21-52-38-186Z/snaps/root-t100249.png`). An ask is answered, not running: close the call when its answer lands, and word the running label without the raw tool id (`buddy-copy.ts:175`).

## Why

The console is the only place a person watches a build; a row that never stops saying WORKING after the build moved on teaches them to distrust every row.

## Done when

An ask's call ends when the answer is recorded (its status names the ending, not running), the row stops saying WORKING, and a CT holds the ask open, answers it, and asserts the row is no longer live while the next step is.

## Evidence

Filled at landing: what ran and where its output is.

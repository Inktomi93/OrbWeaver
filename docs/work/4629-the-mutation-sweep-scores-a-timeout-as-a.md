---
kind: bug
status: doing
updated: 2026-12-03
priority: P2
challenge: A
scores: 2,2,2,1,2
area: server
lane: mutation-gaps
plan: buddy
---

# The mutation sweep scores a timeout as a kill without a case that explains it

## What

Four swept files have mutants whose only detection is a timeout: `verbs/chat.ts`, `persistence/loop.ts`, `verbs/agent-tools.ts` and `verbs/portability.ts`. A mutant that loops forever is scored as killed, so each file's number is higher than its cases can explain, and the sweeps said so in their own rows.

## Why

A timeout is the runner giving up, not the suite proving the change is wrong. These sit in the files a user's replies and money flow through, and the scoreboard reads as coverage they do not have.

## Done when

Every timeout-detected mutant is killed by a case that fails on it and passes on the original, or recorded as an equivalence with the reason the loop cannot terminate otherwise; no swept row scores a timeout as a kill.

## Evidence

Filled at landing: what ran and where its output is.

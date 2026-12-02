---
kind: bug
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: server
lane: workbench-fixes
plan: buddy
---

# The host accepts a blank commit message the child refuses

## What

`packages/workbench/src/run.ts:567` accepts a blank `git commit` message while the child refuses it (`git-command.ts:191`), so a forged or empty frame stores a snapshot labelled with nothing. The two ends disagree about what a legal commit is.

## Why

A snapshot label is how a person finds a version; an empty one is unreadable in the history list, and the disagreement means the host believes it stored something the child would not have.

## Done when

The host refuses a blank or whitespace-only message with the child's own rule (one home for the check), a forged frame cannot store a blank label, and a case drives both ends with the same message and asserts they agree.

## Evidence

Filled at landing: what ran and where its output is.

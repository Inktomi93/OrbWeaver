---
kind: tooling
status: doing
updated: 2026-12-14
priority: P3
challenge: D
scores: 1,0,0,1,0
area: tooling
lane: wt/agent-a3320e80833efcaef
plan: unwired-code
---

# The commit message check refuses a revert with no body and a work-in-progress subject

## What

`scripts/commit-msg-check.sh` exempts a subject that starts with `Revert ` from its body rule and accepts a subject that marks the commit as work in progress; make it require a body that names the reason for a revert and refuse a work-in-progress subject.

## Why

A revert with no body leaves no reason in history, and a work-in-progress subject lands an unfinished commit on main without saying what is missing.

## Done when

The check refuses a bodiless revert and a work-in-progress subject, accepts a revert whose body names the reason, and its suite has a case for each.

## Evidence

Filled at landing: what ran and where its output is.

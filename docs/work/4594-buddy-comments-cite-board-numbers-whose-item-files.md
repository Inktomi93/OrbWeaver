---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,1,2
area: server
lane: buddy-data-fixes
plan: buddy
---

# Buddy comments cite board numbers whose item files are gone

## What

`.claude/rules/comments.md:40` (D141) rules on citing work numbers. The buddy surface carries 22 such cites (22 more in `verbs/loop.ts`, 14 in `contract/` and `substrate/`), and a landed item's file is deleted, so a comment citing its number points at something the board no longer answers and nobody can read.

## Why

A citation is only useful if the reader can follow it; a dead number is noise that costs a search and teaches the next author to cite numbers that will die with them.

## Done when

Every cite in the surface either names what the work is in words or points at a tracked record, per the rule's own bar; a check (or the rule's existing one, if it has teeth) fails a new dead cite.

## Evidence

Filled at landing: what ran and where its output is.

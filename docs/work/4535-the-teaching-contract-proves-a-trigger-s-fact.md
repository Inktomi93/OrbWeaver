---
kind: work
status: doing
updated: 2026-12-02
priority: P2
challenge: B
scores: 1,1,2,2,1
area: tests
lane: authoring-fixes
plan: buddy
---

# The teaching contract proves a trigger's fact row exists, not that it teaches the fact

## What

`tests/contracts/automation/teaching.contract.test.ts:27-30` asserts each trigger's teaching row contains `chatId`. It never compares the row's field list to what the resolver actually returns, so a renamed resolver field would teach a predicate that silently never matches. All rows are accurate today.

## Why

A predicate the model writes from the teaching and that can never match is the quietest failure the authoring seam can have: the rule saves, the engine runs it, and it never fires.

## Done when

The contract derives each trigger's fact fields from the resolver (or from the one table the resolver reads) and asserts the teaching lists exactly those, so a rename on either side fails; a planted rename is shown red.

## Evidence

Filled at landing: what ran and where its output is.

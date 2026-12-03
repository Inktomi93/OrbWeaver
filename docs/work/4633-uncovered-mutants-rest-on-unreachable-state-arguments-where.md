---
kind: work
status: doing
updated: 2026-12-03
priority: P3
challenge: B
scores: 1,1,2,3,1
area: server
lane: unreachable-types
plan: buddy
---

# Uncovered mutants rest on unreachable-state arguments where a type could close them

## What

Several swept rows record a mutant as uncovered because the state it mutates cannot happen: the registration-gap throw in `verbs/expert-tools.ts`, the one-item side-generation contract in `verbs/hatch-run.ts`, the non-enabled-and-null state in `verbs/approval.ts`, and the catch in `verbs/react.ts`. Each is an argument, not a type.

## Why

The house rule is to close an impossible case with a type, never with a runtime branch. An argument in a report is reviewable but not checkable, and the next author who widens the state reopens the branch without noticing.

## Done when

Each impossible state is unrepresentable in the type that would carry it (no runtime branch to mutate), or a forced case enters it; the sweep row says which, and no row rests on a prose argument alone.

## Evidence

Filled at landing: what ran and where its output is.

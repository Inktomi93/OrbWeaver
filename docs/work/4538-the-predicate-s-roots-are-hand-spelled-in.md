---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,1
area: server
lane: authoring-fixes
plan: buddy
---

# The predicate's roots are hand-spelled in two places, and the teaching names the wrong order

## What

`packages/server/src/domain/buddy/verbs/expert-tools.ts:146` and `packages/server/src/domain/automation/persistence/validate.ts:260` spell "only event, global and now" by hand, while `teaching.ts:155-157` claims the wrong root order and the wrong selection mechanism (the validator takes the AST's first-seen root, `validate.ts:256`). The roots and their precedence are one contract that the validator, the teaching and the model's own text each restate.

## Why

A model told the wrong root order writes a predicate that resolves against the wrong context; the validator accepts it and the rule misreads every event. The second spelling is the copy that drifts.

## Done when

One importable roots tuple drives the validator, the teaching and the tool text, so a new root or a precedence change fails `tsc` where any of them misses it; the teaching states the order the validator actually applies.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,0,1,1
area: inference
plan: model-facts
---

# RPG and agent-sdk leftovers: audit-round truncation and reap guards

## What

Give the RPG inventory-audit forced round the same visible failure on a `length` cut with no calls that the tool round and resync now have (`structured.ts:103-127`). Cover the agent-sdk session reap's store-frame drop and its primary guard (`store.ts:271`, `session-entries.ts:118`) with cases. Have `session-lineage-reap.int.test.ts:14` import the bound instead of copying it.

## Why

Code review of the inference-misc lane: the audit round still folds a cut as a silent no-writes round, and two reap behaviours had surviving mutants.

## Done when

A cut audit round fails visibly, and each reap guard has a case that goes red when it is removed.

## Evidence

Filled at landing: what ran and where its output is.

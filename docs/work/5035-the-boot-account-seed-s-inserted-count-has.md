---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,1
area: server
lane: wt/agent-ac85420d12224004a
plan: model-facts
---

# The boot account seed's inserted count has a reader or is dropped

## What

Read the count `seedBootAccounts` returns, in the boot log or readiness, or make it return nothing.

## Why

The knip pass moved its tests to the boot runner, and nothing reads the count any more.

## Done when

The count reaches a named reader with a case, or the function returns void and the graph lists no row for it.

## Evidence

Filled at landing: what ran and where its output is.

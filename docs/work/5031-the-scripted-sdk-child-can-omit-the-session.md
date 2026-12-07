---
kind: tooling
status: doing
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tests
lane: wt/agent-a3f063f5b368db437
plan: model-facts
---

# The scripted SDK child can omit the session id

## What

Let the scripted agent SDK child send a result without `session_id`, so the runner's missing-session branch has a case.

## Why

The vendor can omit it, but the scripted child always sends one, so that branch runs untested.

## Done when

A `runChatTurn` case states the outcome of a result with no session id, proved red.

## Evidence

Filled at landing: what ran and where its output is.

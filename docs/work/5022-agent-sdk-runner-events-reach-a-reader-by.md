---
kind: work
status: doing
updated: 2026-12-07
priority: P2
challenge: C
scores: 1,1,1,1,1
area: inference
lane: wt/agent-a3f063f5b368db437
plan: model-facts
---

# Agent SDK runner events reach a reader by name

## What

Project each runner event kind by name in the wire outcome, and raise `model_downgrade`, `permission_leak` and a rejected `rate_limit` as turn warnings.

## Why

The wire capture dumps these events raw, which D360 counts as no read, so a model downgrade or permission leak never reaches the user.

## Done when

A `runChatTurn` case on the scripted SDK child shows each event, proved red first.

## Evidence

Filled at landing: what ran and where its output is.

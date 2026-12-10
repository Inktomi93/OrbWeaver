---
kind: bug
status: open
updated: 2026-12-10
priority: P3
challenge: D
scores: 0,0,1,0,0
area: inference
plan: model-facts
---

# An agent-sdk init frame missing its session id or key source refuses as a malformed message

## What

The init-frame guard throws a plain error, and the agent-sdk message read converts only schema errors to its malformed-message refusal. The guard's error therefore reaches the turn's error mapping as a retryable server fault. The session id parse beside it has the same shape. Make both raise the same non-retryable malformed-message refusal the schema path raises.

## Why

A runtime release that drops a field the resume lookup depends on is reported as a transient server fault, which invites a retry that cannot succeed and hides the real cause.

## Done when

A message-read test with an init frame lacking the key source, and one lacking the session id, sees the malformed-message refusal, non-retryable, red against the current tree.

## Evidence

Filled at landing: what ran and where its output is.

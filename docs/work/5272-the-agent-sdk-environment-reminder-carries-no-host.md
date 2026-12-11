---
kind: bug
status: open
updated: 2026-12-11
priority: P2
challenge: B
scores: 1,2,1,1,1
area: inference
plan: inference-flow
---

# The agent-sdk environment reminder carries no host facts

## What

The agent-sdk runtime's context reminder names the platform, shell, OS version, model id, date and a downloads instruction on every chat. No env switch removes them without also dropping hook context (`CLAUDE_CODE_SIMPLE` kills hooks and seeded attachments). Strip or replace the reminder through a supported runtime door, found from the shipped runtime's own surface.

## Why

Host facts about the server box reach the model on every agent-sdk chat, which leaks the host and steers the character's prose. Found by the 0150 lane (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

A captured agent-sdk request body carries no host fact, proven by a test over the production spawn, and hooks plus seeded attachments still work.

## Evidence

Filled at landing: what ran and where its output is.

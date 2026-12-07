---
kind: work
status: doing
updated: 2026-12-07
priority: P3
challenge: B
scores: 1,2,1,1,1
area: inference
lane: wt/agent-ac85420d12224004a
plan: model-facts
---

# Agent SDK session store, prompt boundary and catalog timeouts have cases

## What

Cover the agent SDK session store branches (write without replace, salt ceiling, persist failure), the system-prompt boundary strip, and the catalog discovery and teardown timeouts, through `runChatTurn` on the scripted child.

## Why

The SDK passes covered the rest of the runner; these stayed open because the failing-write case did not discriminate, the boundary marker is an SDK constant no test world imports, and the timeouts need the runtime timer harness.

## Done when

Each has a case with a stated value proved red, or is recorded unreachable with the reason.

## Evidence

Filled at landing: what ran and where its output is.

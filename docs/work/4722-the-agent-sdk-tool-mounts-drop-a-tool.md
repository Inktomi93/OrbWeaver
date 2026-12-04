---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# The agent-sdk tool mounts drop a tool's input examples without a witness

## What

The agent-sdk wire mounts tools in `turn-input.ts` (`mountToolOffer`) and `terminal-tools.ts`, bypassing the structured planner that now carries `inputExamples` in the rebuilt package, so the examples are dropped with no warning. Carry them in the mounted tool's description or name the drop. Source: lane report `reports/lanes/2026-12-04-model-facts-four-bugs.md`.

## Why

Every stated thing needs a witness; nothing authors examples for agent-sdk tools today, but the drop would be silent when something does.

## Done when

A case mounts a tool with input examples on the agent-sdk wire and finds them carried or a named warning, in the rebuilt package.

## Evidence

Filled at landing: what ran and where its output is.

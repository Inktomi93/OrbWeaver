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

# The agent-sdk wire has no refusal for an unknown block, and not every wire has an unmodelled-frame case

## What

The agent-sdk wire's block handling has no fallback branch for an unknown block type. Refuse it by name, and give each wire an unmodelled-frame case. Review: `reports/code-reviewer/2026-12-04-model-facts-wire.md` P3-1.

## Why

Decision 18 applies to every wire, and only some wires prove it.

## Done when

Each wire has a case that feeds it an unmodelled frame or block and sees a named refusal.

## Evidence

Filled at landing: what ran and where its output is.

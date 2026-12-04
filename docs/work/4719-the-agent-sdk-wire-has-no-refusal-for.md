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

Each wire, the Anthropic messages wire and agent-sdk included, witnesses an unmodelled event, block, frame or delta type with an `unmodelled_wire_field` warning naming it and the route while a turn with content completes, and refuses naming it only when the turn has no content (decision 18 as amended); each has a case in both packages.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: doing
updated: 2026-11-28
priority: P2
challenge: B
area: tooling
lane: wt/agent-a880ecc8557247461
plan: unwired-code
---

# The unwired graph follows a capability row's structuredLimitsFrom into the wire mode limits

## What

Curated capability rows name their structured-output ceilings through output.structuredLimitsFrom (curated/anthropic.ts:71, curated/openai.ts:132), which keys WIRE_SUBSETS\[...].limits (wire-subset.ts:282,295) that target.ts:78 and plan.ts read, but the graph reports six structuredLimits members as never written because it does not follow that keyed indirection (D301).

## Why

A verified false positive must be fixed in the tool, never excused, or the owner's review reads a live mechanism as dead.

## Done when

The graph credits the six members through the mode table read path, a red-first test in tests/tooling/unwired plants a row-to-mode-table read, and a scoped run over packages/contracts and packages/inference no longer lists them.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: doing
updated: 2026-12-11
priority: P2
challenge: B
scores: 2,1,1,2,2
area: inference
lane: wt/agent-a0d797f59e2313171
plan: model-facts
---

# Capability, catalog and planner facts each have one home

## What

From `reports/sweep/2026-12-11-dup-capability-catalog.md` and `-dup-plan-resolve.md`: one paged-list reader and one model-list dial builder (Google sends the row's headers); one row-decoding policy; OpenRouter prices get the hosted plausibility bound; one `effortLevelsOf` with OpenRouter's unreadable allowlist stating nothing; image usage read through the shared usage reader; one home each for the prefill-drop warning, the budget fit, the forced-tool-choice test and warning-code spellings; fix the stale and unrecorded evidence cites and the redundant curated Google rows.

## Why

The same capability and planner facts are computed in several places with different meanings, which produced the o3-pro xhigh bug and Google model lists that drop the connection's headers.

## Done when

Each listed finding is fixed with a test red without it, or refused with path:line evidence, and every evidence cite resolves to a recorded probe or doc row.

## Evidence

Filled at landing: what ran and where its output is.

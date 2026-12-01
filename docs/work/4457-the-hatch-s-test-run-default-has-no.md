---
kind: work
status: doing
updated: 2026-12-01
priority: P3
challenge: B
scores: 1,1,1,2,1
area: buddy
lane: board-followups
plan: buddy
---

# The hatch's test-run default has no ledger entry

## What

`dd08296175` made `test-run` ticked by default at hatch (`packages/client/src/features/buddy/lib/den-model.ts:451`), with the product copy "test runs are on by default, and when to turn them off" and two CTs updated. The owner ruled it in session; no ADR or buddy-plan text records it, and both a reviewer and an auditor read the change as an unexplained reversal of the earlier off-by-default posture. Record the ruling where the trust model lives (D364's neighbourhood, or the buddy plan's trust section): test-run is the consent-bearing grant, it is on by default, and here is the sentence that tells a person how to turn it off. Also state what the off posture was and why it changed, so the next cold author does not re-litigate it.

## Why

A default that grants consent-bearing work without a recorded ruling will be read as an accident by the next reviewer, which is exactly what happened twice today.

## Done when

The ledger or plan names the default, the consent it carries, the copy that tells a person how to turn it off, and the superseded posture; a doc-drift reader can find it from the constant.

## Evidence

Filled at landing: what ran and where its output is.

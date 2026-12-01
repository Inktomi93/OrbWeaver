---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,0,1,2,0
area: client
plan: buddy
---

# The Build log prints a refused call's reason, not the registry's JSON

## What

A call the loop refuses before it runs answers in the tool registry's `{ error }` shape, which `resultLines` in `packages/client/src/features/buddy/lib/den-model.ts` fell back to printing raw. A build stopped at its workspace limit showed `{"error":"refused: the workspace limit: ..."}` in the Workshop log. Print the reason as one warning line.

## Why

Raw JSON in the one log a person reads to understand a stopped build hides the reason it names.

## Done when

A CT asserts a gated refusal's reason appears in the Build log and the `{"error"` JSON does not.

## Evidence

Filled at landing: what ran and where its output is.

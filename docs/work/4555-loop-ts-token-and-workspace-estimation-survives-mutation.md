---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tests
lane: mutation-followup-2
plan: buddy
---

# loop.ts token and workspace estimation survives mutation

## What

Add cases for the prompt estimate sum, the 'sending > room' boundary, the per-entry argument estimates, and the estimate.sent increment. Survivor sites: packages/server/src/domain/buddy/verbs/loop.ts:425:5, 601:7, 612:50, 637:5, 1160:56.

## Why

Five survivors: replacing a sum with a difference, > with >=, or += with -= changes no test's answer, so the workspace-limit arithmetic is unproven.

## Done when

The five listed mutants are killed.

## Evidence

Filled at landing: what ran and where its output is.

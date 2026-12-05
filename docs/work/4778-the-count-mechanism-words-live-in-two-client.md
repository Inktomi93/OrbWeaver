---
kind: bug
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,0,0,1,1
area: client
plan: model-facts
---

# The count-mechanism words live in two client tables, one exported only for tests

## What

The words for a token-count mechanism are spelled in both `features/chat/lib/context-room.ts` and `features/credentials/lib/credentials-names.ts`, and `countName` is exported only so a test can read it, with a dependency-cruiser test-constant admission added for it. Keep one table in the client's names home and read it from both surfaces. Source: `reports/code-reviewer/2026-12-04-model-facts-train-6.md` F3.

## Why

One home per concept: two tables for the same words drift.

## Done when

One table names the count mechanisms, both readouts and the explain view read it, and the test-only export and its admission are gone.

## Evidence

Filled at landing: what ran and where its output is.

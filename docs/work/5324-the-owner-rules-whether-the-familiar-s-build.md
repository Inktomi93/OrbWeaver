---
kind: decision
status: blocked
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,0,1
area: buddy
blocked: owner
---

# The owner rules whether the Familiar's build reaction line draws on the workspace limit

## What

The Familiar's build-end reaction line calls the model outside the workspace limit (`packages/server/src/domain/buddy/verbs/react.ts`, called from `loop.ts`), while D364 says every model call in a workspace draws on its limit. Either amend D364 to exempt the reaction line, or count and gate it like every other workspace call. Source: `reports/code-reviewer/2026-12-11-inference-read-13-domain-seams.md` F2.

## Why

The code and the ruling disagree; one must change.

## Done when

The owner's ruling is recorded and the code or D364 matches it.

## Evidence

Filled at landing: what ran and where its output is.

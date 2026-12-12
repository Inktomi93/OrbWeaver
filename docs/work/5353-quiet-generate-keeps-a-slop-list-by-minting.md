---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# Quiet generate keeps a slop list by minting with its room's speaker names

## What

Quiet generate runs in a room but mints its turn route with null speaker names (`quiet-generate.ts`), so an attached slop list is dropped as "no names". Pass the names its send uses, through the same `speakerNamesFrom` rule the turn pipeline uses. Source: `reports/code-reviewer/2026-12-11-rv14-review.md` leg 5 L5-1.

## Why

A user's slop list silently does nothing on quiet generations in a room.

## Done when

A composed quiet-generate case in a room with a slop list carries the bias, red against the null-names mint.

## Evidence

Filled at landing: what ran and where its output is.

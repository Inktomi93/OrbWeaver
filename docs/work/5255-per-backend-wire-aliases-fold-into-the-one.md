---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# Per-backend wire aliases fold into the one wire member map

## What

From the vocabulary-rule lane (deja:bf25abe9-2547-406e-bdac-86038ecedfb0): replace each per-backend `*_WIRE` alias constant with the `WIRE` member it copies, by codemod, and register `EFFORT_SPELLINGS` and `THINKING_OFF_SPELLINGS` with `orb/vocabulary-literal`.

## Why

A second named constant for one wire member is a second home for the concept, and the two unregistered spelling tuples leave their literals unchecked.

## Done when

- [ ] No `*_WIRE` alias remains, the two tuples are registered, and the rule stays at zero.

## Evidence

Filled at landing: what ran and where its output is.

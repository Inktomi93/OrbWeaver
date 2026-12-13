---
kind: work
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 1,1,1,2,2
area: client
plan: connection-setup-polish
---

# The Add button explains a refusal it already knows

## What

With a refused key, Add stays enabled with no description, and the refusal shows only after the press.

## Why

A keyboard or screen reader user reaches Add with no reason attached.

## Done when

Add carries aria-describedby to the refusal while the key is refused.

## Evidence

Filled at landing: what ran and where its output is.

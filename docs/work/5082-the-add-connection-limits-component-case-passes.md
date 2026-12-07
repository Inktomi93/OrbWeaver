---
kind: bug
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,0
area: client
---

# The add-connection limits component case passes

## What

`tests/client/features/credentials/components/add-connection-limits.ct.tsx` fails at line 432 on main, even with every 5068 source change reverted. Find the cause and fix the product or the case.

## Why

A red component case on main hides a new break in the same dialog.

## Done when

The case passes on main, and the report names the cause.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: doing
updated: 2026-11-29
priority: P3
challenge: C
area: character
lane: wt/agent-a475cc31a5b2a225e
plan: unwired-code
---

# Name ambiguity counts non-ASCII capitals the same on both sides

## What

`ambiguousNamesFor` and `summaryOf` compare names with SQLite `lower()` on one side and JS `toLowerCase()` on the other, which disagree for non-ASCII capitals such as "Élodie".

## Why

Two characters named "Élodie" and "élodie" are not flagged ambiguous, so the library and Stats show them unqualified.

## Done when

Both sides fold names the same way, and a test with two non-ASCII same-named characters flags them ambiguous in the library and in Stats.

## Evidence

Filled at landing: what ran and where its output is.

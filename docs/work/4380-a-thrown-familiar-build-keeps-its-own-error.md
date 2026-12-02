---
kind: bug
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: buddy
lane: loop-polish
plan: buddy
---

# A thrown familiar build keeps its own error when its notice fails

## What

On a thrown build, the catch path's end notice can throw and replace the build's own error.

## Why

The user and the log then see the notice fault instead of why the build failed.

## Done when

A thrown build whose notice also fails records and reports the build's own error and logs the notice fault; a red-first persistence case covers it.

## Evidence

Filled at landing: what ran and where its output is.

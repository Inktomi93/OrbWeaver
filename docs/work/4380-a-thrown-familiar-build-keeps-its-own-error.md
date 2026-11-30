---
kind: bug
status: open
updated: 2026-11-30
priority: P3
challenge: D
area: buddy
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

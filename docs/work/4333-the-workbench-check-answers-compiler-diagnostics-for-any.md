---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: B
area: buddy
plan: buddy
---

# The workbench check answers compiler diagnostics for any file text

## What

Make the workbench type check return the compiler's diagnostics for a file of arbitrary text, never the checker-fault answer.

## Why

A garbage file answers `the checker sent a malformed verdict` with exit 124, so the user sees a checker fault instead of the plugin's error.

## Done when

The same garbage file answers compiler diagnostics with the check's failure exit, red-first.

## Evidence

Filled at landing: what ran and where its output is.

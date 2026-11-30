---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: D
area: buddy
plan: buddy
---

# Workbench paths refuse bidi and zero-width characters

## What

`workspacePath` (`packages/workbench/src/paths.ts:20`) refuses only control characters, so bidi overrides and zero-width characters pass and can spoof file names in a diff the user approves.

## Why

The diff is what the user approves; a spoofed path hides what changes.

## Done when

Paths with bidi or zero-width characters are refused by name, with cases for each class.

## Evidence

Filled at landing: what ran and where its output is.

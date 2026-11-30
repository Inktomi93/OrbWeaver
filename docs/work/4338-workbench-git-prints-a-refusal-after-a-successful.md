---
kind: bug
status: open
updated: 2026-11-30
priority: P3
challenge: C
area: buddy
plan: buddy
---

# Workbench git prints a refusal after a successful commit

## What

Stop the workbench `git` from printing `git: refused: malformed request` on stderr after a commit that succeeded with exit 0.

## Why

The false refusal line misleads the model into thinking its commit failed.

## Done when

A successful commit prints no refusal line, red-first.

## Evidence

Filled at landing: what ran and where its output is.

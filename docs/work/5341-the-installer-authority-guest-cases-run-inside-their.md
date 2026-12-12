---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,0
area: tests
---

# The installer-authority guest cases run inside their time budget under load

## What

Two installer-authority guest cases in the plugin suites sit at their time budget and time out under a full-suite run, then pass alone (`reports/lanes/2026-12-11-rp16-tool-object-root.md`, leg 2 draft). Find what they spend the time on and cut it, or give a proven-slow case the `slow` tag per the test-authoring checklist; never just raise the timeout.

## Why

A case near its budget fails merge floors at random and trains authors to ignore reds.

## Done when

Both cases pass ten sequential full-suite runs under load, with the cause named in the commit.

## Evidence

Filled at landing: what ran and where its output is.

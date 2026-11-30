---
kind: bug
status: open
updated: 2026-11-30
priority: P2
challenge: C
area: buddy
plan: buddy
---

# An honest familiar build stays under the workspace file limit

## What

The workbench build stub writes its output into `/work` without counting it against the workspace file and byte limits, so an honest build that lands near the limit ends the run as crashed and loses its changes.

## Why

A user's familiar loses a whole build for doing nothing wrong.

## Done when

A build whose output would cross the limit is refused as an ordinary command refusal that keeps the run; a red-first case covers it.

## Evidence

Filled at landing: what ran and where its output is.

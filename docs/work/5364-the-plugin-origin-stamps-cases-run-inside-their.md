---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: D
scores: 1,0,0,1,0
area: tests
---

# The plugin-origin-stamps cases run inside their budget

## What

`plugin-origin-stamps.int.test.ts` cases run 3.5 to 4.5 s against a 5 s budget and time out under load. Measure where the time goes; if it is a real plugin host boot, apply the `slow` tag per the authoring checklist, as 5341 did. Source: `reports/lanes/2026-12-12-iw24-inference-wire-p3s.md` draft 4.

## Why

A case near its budget turns merge floors red under normal load.

## Done when

The cases pass ten runs at four workers under normal load, with the cause named.

## Evidence

Filled at landing: what ran and where its output is.

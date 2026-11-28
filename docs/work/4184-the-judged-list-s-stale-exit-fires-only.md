---
kind: tooling
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: tooling
lane: claude-b
plan: unwired-code
---

# The judged list's stale exit fires only in the root that holds the list

## What

A stale deliberate row now exits the scans only when the scanned root holds tooling/src/unwired/deliberate.ts, but a stale judged row in tooling/src/unwired/judged-fields.ts still exits in planted and sub-package roots.

## Why

Planted test roots and sub-package runs read a stale judged row as a failure they cannot fix.

## Done when

The judged list's stale exit follows the same root rule as the deliberate list, with a planted root case that stays green and a real root case that fails.

## Evidence

Filled at landing: what ran and where its output is.

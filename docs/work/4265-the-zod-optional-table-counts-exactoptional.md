---
kind: tooling
status: open
updated: 2026-11-29
priority: P3
challenge: D
area: tooling
plan: unwired-code
---

# The zod optional table counts exactOptional

## What

Add `exactOptional` to `ZOD_OPTIONAL` in the unwired graph so a member declared with `.exactOptional()` is read as optional like `.optional()`.

## Why

A lane found the table misses it, so exactOptional members are judged as required.

## Done when

A planted-tree test with an `.exactOptional()` member is red before the change and green after.

## Evidence

Filled at landing: what ran and where its output is.

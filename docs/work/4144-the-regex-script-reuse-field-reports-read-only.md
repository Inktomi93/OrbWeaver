---
kind: bug
status: open
updated: 2026-11-28
priority: P3
challenge: C
area: tooling
plan: unwired-code
---

# The regex script reuse field reports read-only although the preview writes it

## What

pnpm unwired graph reports regexScripts.reuse as read-only, but preview\.ts writes reuse.

## Why

A wrong bucket hides a real write path from the owner's review.

## Done when

The graph credits the preview\.ts write of reuse, or the lane shows the write never reaches the column, with a red-first case in tests/tooling/unwired.

## Evidence

Filled at landing: what ran and where its output is.

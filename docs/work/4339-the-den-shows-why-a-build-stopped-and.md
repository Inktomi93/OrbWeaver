---
kind: work
status: doing
updated: 2026-12-01
priority: P2
challenge: B
scores: 2,1,1,2,1
area: buddy
lane: den-stopped
plan: buddy
---

# The Den shows why a build stopped and the checks it ran

## What

When a build ends `failed-checks` or `capped`, the Den shows the failing check's output or the limit stop instead of an empty reply line. A long build shows its check runs, not one long reply.

## Why

The live drive found that a stopped build has an empty `reply`, so the Den shows nothing, and that a 36-step build reads as one wall of text with no checks visible.

## Done when

CTs show the failed-check output, the limit stop with its raise action, and the check runs of a multi-step build.

## Evidence

Filled at landing: what ran and where its output is.

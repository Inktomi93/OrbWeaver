---
kind: tooling
status: open
updated: 2026-12-01
priority: P2
challenge: C
scores: 1,2,0,0,1
area: tooling
---

# The orchestrator and lane skills route and size work by rank

## What

The orchestrator skill's role routing and lane-shape rules and the lane skill do not use the rank.

## Why

The rank exists to choose the role, the model and the batch size, and to let a lane report a wrong rank.

## Done when

The orchestrator skill's role routing names the rank each role takes and how many items of each rank fill a lane, the unattended mode names the ranks it may dispatch, the lane skill tells a lane to report a rank its work disproved, and both follow .claude/rules/writing.md.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: doing
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: rpg
lane: wt/agent-ae6be6cc24995591f
plan: inference-flow
---

# A delta write keeps a tracker meter within its ceiling

## What

In the rp16 review's control turn, a delta tracker with max 100 read 107 after a +7 write on claude-opus-5-5 (`reports/code-reviewer/2026-12-11-rp16-review.md`, suspicions). Prove whether a model delta can push a meter past `trackerCeiling(def, value)` (D113), and fix the write path if it can.

## Why

A meter past its ceiling shows impossible state on the Status card and in the reminder the model reads.

## Done when

A composed case proves the cause: an unread meter starts at its ceiling and an unclamped delta reads past it, as the recorded design intends (the opt-in bound is 5345).

## Evidence

Filled at landing: what ran and where its output is.

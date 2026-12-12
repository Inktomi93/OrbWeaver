---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: rpg
plan: inference-flow
---

# A delta write keeps a tracker meter within its ceiling

## What

In the rp16 review's control turn, a delta tracker with max 100 read 107 after a +7 write on claude-opus-5-5 (`reports/code-reviewer/2026-12-11-rp16-review.md`, suspicions). Prove whether a model delta can push a meter past `trackerCeiling(def, value)` (D113), and fix the write path if it can.

## Why

A meter past its ceiling shows impossible state on the Status card and in the reminder the model reads.

## Done when

A composed case applies a delta past the ceiling and reads the value clamped, or proves the 107 came from a raised per-carrier max, with the cause named.

## Evidence

Filled at landing: what ran and where its output is.

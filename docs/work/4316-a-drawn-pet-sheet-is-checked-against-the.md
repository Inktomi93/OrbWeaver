---
kind: work
status: open
updated: 2026-11-29
priority: P3
challenge: C
area: buddy
plan: buddy
---

# A drawn pet sheet is checked against the pose grid

## What

Check that a sheet from `buddy.drawPet` matches the own-sheet pose grid's dimensions and frame counts before it is stored as the pet.

## Why

An image model can return a sheet of any size, so a mismatched sheet would play broken frames.

## Done when

A drawn sheet that misses the grid is refused by name with a test, and a correct one plays every pose.

## Evidence

Filled at landing: what ran and where its output is.

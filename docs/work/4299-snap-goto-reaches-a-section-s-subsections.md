---
kind: tooling
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,1,0,2,0
area: tooling
plan: test-foundation
---

# Snap goto reaches a section's subsections

## What

Make `pnpm snap --goto` land on a subsection inside a section, such as the buddy subsection of the settings pane, instead of only the section's top.

## Why

A buddy lane had to scroll the pane with `--eval` to reach the subsection it needed to snap.

## Done when

`pnpm snap --goto` with a subsection target snaps that subsection in view, with a snap test over a section that holds more than one subsection.

## Evidence

Filled at landing: what ran and where its output is.

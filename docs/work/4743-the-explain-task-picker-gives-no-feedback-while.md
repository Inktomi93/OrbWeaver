---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: D
scores: 0,0,0,1,0
area: client
plan: model-facts
---

# The explain task picker gives no feedback while a new explanation loads

## What

The connection editor sets the explain task inside a transition but discards its pending flag, so switching the picker shows nothing until the new explanation arrives. Show the pending state through the existing primitive the house uses for a pending select or region. Source: `reports/code-reviewer/2026-12-04-model-facts-train-3.md`.

## Why

A control that changes nothing visible for a moment reads as broken.

## Done when

Switching the explain task shows a pending state until the rows update, with a CT.

## Evidence

Filled at landing: what ran and where its output is.

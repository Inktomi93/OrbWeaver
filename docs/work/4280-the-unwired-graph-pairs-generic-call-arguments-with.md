---
kind: tooling
status: doing
updated: 2026-11-29
priority: P3
challenge: B
area: tooling
lane: wt/agent-acaed63d106bc54a2
plan: unwired-code
---

# The unwired graph pairs generic call arguments with the instantiated parameter type

## What

In `tooling/src/unwired/graph`, pair a generic call's arguments with the resolved signature's instantiated parameter type instead of escaping them or pairing only against the constraint, so a table passed to a prop typed `Readonly<Record<S, StatusEntry>>` (the status chip badge tables) is read.

## Why

Every generic call's arguments currently escape, a false-positive class that reports the badge tables write-only.

## Done when

A planted case and a control go red first, the parked red case is restored, and a whole-tree diff is recorded in the item.

## Evidence

Filled at landing: what ran and where its output is.

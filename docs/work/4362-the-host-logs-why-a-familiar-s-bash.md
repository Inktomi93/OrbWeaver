---
kind: work
status: open
updated: 2026-11-30
priority: P3
challenge: D
area: buddy
plan: buddy
---

# The host logs why a familiar's bash run stopped

## What

A bash run that stops as crashed reaches only the model's tool error; no host log records the stop or its reason. Log each stop with its reason on the host, then give the stop a finer code that log reads.

## Why

A hostile or broken run leaves no trace an operator can find.

## Done when

A forged frame, a cap breach and a path outside the rules each leave a host log entry naming the reason; a test reads the entries.

## Evidence

Filled at landing: what ran and where its output is.

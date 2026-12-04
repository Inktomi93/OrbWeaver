---
kind: bug
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# A context window of zero or less is accepted from a vendor catalog

## What

`context.window` in the capability schema is an unbounded `z.number()`, and the advertised tier forwards a vendor `contextLength` of 0. Refuse a non-positive window in the schema and skip it at the advertised tier with a reason. Source: lane report `reports/lanes/2026-12-04-door-rows-and-cleanup.md`.

## Why

A zero window reads as a real limit and makes every history fit refuse or truncate.

## Done when

The schema refuses a window at or below zero, the advertised tier skips such a row naming the reason, with cases.

## Evidence

Filled at landing: what ran and where its output is.

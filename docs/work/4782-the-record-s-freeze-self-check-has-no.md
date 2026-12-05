---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: D
scores: 0,0,0,1,0
area: inference
plan: model-facts
---

# The record's freeze self-check has no case that feeds it a bad tree

## What

The fact record checks a restated tree before it freezes it, and no case feeds it one that fails: a `restate` writing `window: -5` reaches the guard and nothing covers it. The bad value still fails later at the `valuesOf` and `explainOf` parses. Add a case through the record's door that plants a bad tree and asserts the guard refuses it by name. Source: the swap commit 2 review, C7.

## Why

A guard no case reaches can be deleted green, leaving the later parses as the only line.

## Done when

A case plants an invalid restated tree and asserts the self-check's refusal, red when the check is removed.

## Evidence

Filled at landing: what ran and where its output is.

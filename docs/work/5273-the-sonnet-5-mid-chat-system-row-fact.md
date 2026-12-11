---
kind: bug
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,1,1,1,0
area: inference
plan: inference-flow
---

# The Sonnet 5 mid-chat system row fact matches a live probe

## What

The vendor doc lists mid-conversation system messages from Sonnet 5.5, while `SYSTEM_ROW_MODELS` keeps `claude-sonnet-5`. Settle the row with a live probe on `claude-sonnet-5` and set the fact to what the probe shows.

## Why

A wrong model fact sends a system row a model may refuse, failing the turn. Found by the 0150 lane (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

The fact for `claude-sonnet-5` matches a recorded live probe, cited beside the fact.

## Evidence

Filled at landing: what ran and where its output is.

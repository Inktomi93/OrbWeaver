---
kind: bug
status: open
updated: 2026-11-30
priority: P3
challenge: C
area: plugins
---

# A plugin that stalls until every call is cancelled still earns strikes

## What

An excused cancel (`activate.ts:246,278`) records no strike, so a plugin parked on a host await that every caller cancels before the settlement wall never reaches `PLUGIN_CRASH_DISABLE_THRESHOLD` and is never auto-disabled (D347).

## Why

A plugin that never answers keeps taking a slot on every call with no path to being switched off.

## Done when

A plugin cancelled while stalled past a bound counts toward its strikes, or D347 records why it must not, with a case of repeated stalled cancels.

## Evidence

Filled at landing: what ran and where its output is.

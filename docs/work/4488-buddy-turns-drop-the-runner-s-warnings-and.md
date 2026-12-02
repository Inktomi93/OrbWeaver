---
kind: bug
status: doing
updated: 2026-12-02
priority: P3
challenge: B
scores: 1,1,1,2,2
area: server
lane: turn-semantics
plan: buddy
---

# Buddy turns drop the runner's warnings and events

## What

Chat records and surfaces the runner's events (`domain/chat/engine/engine.ts:1436-1440`); the buddy's outcome hardcodes `warnings: []` and `events: []` (`foundation/observability/debug/wire-capture.ts:195-198`, via `buddyTurnOutcome`). A dropped sampling knob, a refused structured mode or a provider notice therefore vanishes on a build and never reaches the step record.

## Why

The instrument that was built to explain a build is silently dropping the provider's own warnings on the one path that needed them.

## Done when

A build's outcome carries the runner's warnings and events, the step record shows them, and a test drives a warning-producing request through the buddy path and finds it in `__orb.buddy(id)`.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-05
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
plan: test-foundation
---

# The server testkit has no chat room that drives the agent-sdk wire

## What

The composed server chat room drives the HTTP provider wires only, so a runner warning on the agent-sdk wire, such as `context_window_clamped` with `askedWindow` and `appliedWindow`, cannot be asserted on the emitted `settings_adjusted` bus event; its pass-through through `toChatWarning` is covered only by the types. Add a composed room that drives the agent-sdk wire with the scripted runtime. Source: the 4763, 4765 and 4753 lane report.

## Why

A field that crosses the chat bus from the agent-sdk wire has no test that reads it on the far side.

## Done when

A server test drives an agent-sdk turn through the composed room and asserts `askedWindow` and `appliedWindow` on the emitted `settings_adjusted` event.

## Evidence

Filled at landing: what ran and where its output is.

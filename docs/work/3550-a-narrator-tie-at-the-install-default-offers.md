---
kind: bug
status: open
updated: 2026-12-01
priority: P3
challenge: B
scores: 1,2,1,2,1
area: chat
plan: chat-html-and-presets
---

# A narrator tie at the install default offers character controls that cannot lift the row

## What

When the characters that hold a narrator row plain all inherit the install default, the notice offers each character's Trust control, and raising one leaves the row plain.

## Why

The remedy the notice offers does not work.

## Done when

When the binding step comes from the install default the notice says so and offers the install control to an admin, and a component test covers it.

## Evidence

Filled at landing: what ran and where its output is.

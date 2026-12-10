---
kind: bug
status: open
updated: 2026-12-10
priority: P2
challenge: B
scores: 2,1,2,1,2
area: inference
plan: model-facts
---

# Reasoning on with Model default sends the model's default effort

## What

A preset with Reasoning switched on and effort left on Model default sends thinking at the model's own default effort (Opus 4.5 and every effort-mode model), and the readout reads thinking as sent on.

## Why

Owner ruling: a switch that reads on while the wire sends thinking off is a lie; UX review saw 'thinking is sent off' beside Reasoning on for Opus 4.5 (surface 7).

## Done when

A resolve test shows Reasoning on with no effort sending the model's default effort for an effort-mode model, red against the current wire, and the readout line for that preset says thinking is sent.

## Evidence

Filled at landing: what ran and where its output is.

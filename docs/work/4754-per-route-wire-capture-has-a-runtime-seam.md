---
kind: work
status: open
updated: 2026-12-04
priority: P3
challenge: C
scores: 1,0,1,1,1
area: inference
plan: model-facts
---

# Per-route wire capture has a runtime seam but no server door to switch it on

## What

4693 built `InferenceRuntime.wireCapture` to start and stop a capture per connection or route key with bounded turns, but no server door calls it, so an operator still has only the server-wide switch. Add an owner-only door that starts and stops a scoped capture, and show its state. Source: lane report `reports/lanes/2026-12-04-model-facts-4653-4689-4693.md`.

## Why

Debugging one route still means capturing everything until an operator can reach the scoped switch.

## Done when

An owner starts a capture for one connection or route through a server door, only that route's turns are captured up to the bound, stopping it ends the capture, with cases.

## Evidence

Filled at landing: what ran and where its output is.

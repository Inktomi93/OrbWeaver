---
kind: tooling
status: open
updated: 2026-11-28
priority: P3
challenge: D
area: inference
plan: test-foundation
---

# openrouter-tool-replay runs under the slow tag

## What

The openrouter-tool-replay suite times out on a cold or loaded box and passes when rerun alone.

## Why

A suite that fails only on load reads as a regression in unrelated work.

## Done when

The suite carries the house slow tag or a budget that holds under load, and passes on repeat runs on a loaded box.

## Evidence

Filled at landing: what ran and where its output is.

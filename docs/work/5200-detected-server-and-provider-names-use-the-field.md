---
kind: bug
status: open
updated: 2026-12-10
priority: P3
challenge: D
scores: 1,0,0,1,0
area: client
plan: model-facts
---

# Detected server and provider names use the field value text style

## What

'Detected: vLLM' and the provider name in the connection editor render in the field-value text style instead of 10.5px, larger than the help text under them (5089).

## Why

UX review found both read smaller than their own help text on phone and desktop (surface 1b).

## Done when

Both render at the field-value type token, checked with a computed-style assertion in the editor CT.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-12-07
priority: P3
challenge: C
scores: 1,1,0,1,0
area: inference
plan: model-facts
---

# Cross-route suite leftovers: agent SDK cut, NanoGPT Kimi forced choice and the effort stamp

## What

From the cross-route suite (4961): the Agent SDK fails a max-output cut instead of returning a truncated reply; NanoGPT Kimi with a forced required choice once answered with no tool call and did not reproduce; with requiresReasoningOff dropped, GPT-6 Luna chat sends `reasoning_effort: "none"` but stamps `appliedEffort: "low"`.

## Why

A cut reply should keep its text, an unreproduced fault needs a verdict, and the stamp must name what was sent.

## Done when

A cut SDK turn returns its text with finish length, the Kimi fault reproduces or closes as unprovable, and the stamp names the effort sent.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: decision
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# A 2xx streaming reply torn before its first delta is classified by the Fetch rule

## What

A 2xx streaming reply torn mid-stream before the first delta is retried as a server fault. Decide this against the Fetch row of `ai-sdk-surface.md` and pin the outcome with a case. Source: `reports/lanes/2026-12-12-iw24-inference-wire-p3s.md` draft 1.

## Why

A retry of a torn reply can bill twice when the provider already began the turn.

## Done when

The ruling is recorded beside the Fetch row and a composed case pins the torn-before-first-delta outcome.

## Evidence

Filled at landing: what ran and where its output is.

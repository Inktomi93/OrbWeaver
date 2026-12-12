---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,0,0,1,1
area: inference
plan: inference-flow
---

# Torn JSON reads take the injected clock

## What

`fetchJson` torn reads carry no injected `now`, so their reset uses the default clock. Thread the caller's clock through. Source: `reports/lanes/2026-12-12-iw24-inference-wire-p3s.md` draft 2.

## Why

A default clock in a reset path makes its timing untestable and drifts from the injected one.

## Done when

A torn-read case with an injected clock reads its reset from that clock, red on the default.

## Evidence

Filled at landing: what ran and where its output is.

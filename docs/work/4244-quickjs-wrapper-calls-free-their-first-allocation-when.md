---
kind: bug
status: open
updated: 2026-11-29
priority: P3
challenge: B
area: plugins
plan: unwired-code
---

# QuickJS wrapper calls free their first allocation when the second fails

## What

NewPromiseCapability and GetOwnPropertyNames in the QuickJS wrapper can leak a value when the call fails between two of its allocations.

## Why

A guest near its memory wall can drive these paths repeatedly; each leak is host memory the guest's limit stops counting once freed values are lost.

## Done when

Both paths free what they allocated when a later allocation fails, with a near-wall test for each that is red on today's wrapper.

## Evidence

Filled at landing: what ran and where its output is.

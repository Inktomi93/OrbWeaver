---
kind: work
status: open
updated: 2026-11-29
priority: P3
challenge: C
area: buddy
plan: buddy
---

# The workbench check stops a pathological type at its deadline

## What

Add a test that a /work plugin whose types make the compiler run unbounded stops `check` at its checker Worker's deadline with a named reason.

## Why

A model-written plugin can hang the type checker; the deadline is the only guard and has no test.

## Done when

A pathological-type case through the workbench door stops at the deadline, and removing the deadline turns it red.

## Evidence

Filled at landing: what ran and where its output is.

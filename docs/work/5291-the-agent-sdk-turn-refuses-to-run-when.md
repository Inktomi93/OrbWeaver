---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: inference
plan: inference-flow
---

# The agent-sdk turn refuses to run when the host-context plugin did not load

## What

Every spawn now re-checks the plugin files, but a delete between that check and the runtime's startup still lets the runtime skip the missing plugin silently, and the turn carries host facts. Read the runtime's `initializationResult().plugins_applied` after spawn and fail the turn with a named error when the host-context plugin is absent, instead of sending a turn that leaks.

## Why

The if11 security review (`reports/security/2026-12-11-if11-review.md`) names the remaining fail-open window; the seal must fail closed (deja:bf25abe9-2547-406e-bdac-86038ecedfb0).

## Done when

A spawn whose plugin is removed after the check fails with a named error and sends nothing, proven by the real-runtime host-context test with a planted late delete.

## Evidence

Filled at landing: what ran and where its output is.

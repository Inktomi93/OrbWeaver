---
kind: work
status: doing
updated: 2026-11-28
priority: P3
challenge: C
area: client
lane: wt/agent-aa749038c9b598503
plan: unwired-code
---

# Macro diagnostics stay cheap on every field render and admin provider copy has its names home

## What

From the depth, macros and providers train review: macroTextDiagnostics runs the whole macro engine on every MacroField render with no memo (about 61 ms for a CEL-heavy expression), and the admin Providers form's validator and toast copy is written inline instead of in user-admin-names.ts.

## Why

A slow render on every keystroke is felt in long fields, and inline copy drifts from its names home.

## Done when

Diagnostics run once per settled value (memoized on text and catalog), measured below a frame on the heavy case, and the Providers copy lives in user-admin-names.ts.

## Evidence

Filled at landing: what ran and where its output is.

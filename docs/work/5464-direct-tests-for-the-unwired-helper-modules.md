---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,0,1,1
area: tooling
lane: wt/agent-a3320e80833efcaef
plan: test-foundation
---

# Direct tests for the unwired helper modules

## What

The unwired helper modules urls, selectors, routes, css, spellings, patterns, pprof, doors, parse-reads, list-methods, forgotten-exports, classify and the unwired cli have no direct case on their own failure mode.

## Why

A helper covered only through a whole scan can break in a way the scan suites never plant, and the failure then reads as a scan defect.

## Done when

Each listed module has a direct case on its own failure mode, or the report names the scan suite case that fails when that module's behaviour breaks.

## Evidence

Filled at landing: what ran and where its output is.

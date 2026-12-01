---
kind: tooling
status: open
updated: 2026-12-01
priority: P3
challenge: C
scores: 1,0,0,1,1
area: tooling
plan: test-foundation
---

# The mutation sandbox carries the law docs a test reads

## What

Make `pnpm test:mutation`'s sandbox copy the law docs that tests read, so a run over server code gives a verdict instead of failing its dry run on an unrelated CSRF test.

## Why

A mutation run over the node-flags change gave no verdict because the sandbox lacked a law doc the CSRF exemption test reads.

## Done when

`pnpm test:mutation` over a server file whose suite includes the CSRF exemption test completes its dry run and reports a verdict.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,0
area: tests
---

# The local-light kernel shared-worker case passes under load

## What

The shared-worker-alone case in `tests/inference/backends/local-light/model-cache-kernel.int.test.ts` times out on its `hold:start:` poll in about two of three runs on a busy box and leaves an unhandled `worker stopped (closed)` rejection. Find the cause and fix it; never raise the timeout. Source: `reports/lanes/2026-12-11-sl13-secret-leaks.md` draft 2.

## Why

It fails the floor of any lane that runs the inference backends suite.

## Done when

Ten sequential runs pass under load with no unhandled rejection, with the cause named in the commit.

## Evidence

Filled at landing: what ran and where its output is.

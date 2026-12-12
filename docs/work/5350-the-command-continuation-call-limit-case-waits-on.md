---
kind: bug
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,0,1,0
area: tests
---

# The command continuation call-limit case waits on a real signal, not the default poll

## What

`tests/server/infra/plugin-host/process-runtime-continuations.int.test.ts` case "a returned command continuation reaches the parent's call limit" fails on main through an `expect.poll` on its default timeout: three of three runs alone, and three of three with main's copy of every plugin file rb18 touched (`reports/lanes/2026-12-11-rb18-rules-vendor-cites.md`). Find why the continuation is slower than the poll and wait on the call-limit outcome itself.

## Why

A case red on main hides real plugin-host regressions in every merge floor.

## Done when

The case passes ten sequential runs with no wall-clock poll, with the cause named in the commit.

## Evidence

Filled at landing: what ran and where its output is.

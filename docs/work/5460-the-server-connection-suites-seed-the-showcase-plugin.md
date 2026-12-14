---
kind: bug
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,1,0,1,1
area: plugins
lane: wt/agent-a7d058fb772a52417
---

# The server connection suites seed the showcase plugin without logging lifecycle errors

## What

Suites under `tests/server/domain/connection` pass but log repeated `showcase-plugin seed failed` and `plugin lifecycle is closed` errors, so a seed runs after the plugin lifecycle it needs has closed.

## Why

A suite that passes while its seed fails hides a teardown or ordering bug, and the noise buries real errors in the run log.

## Done when

The connection suites run with no showcase seed or closed-lifecycle error in their output, and the seed either completes inside the lifecycle or is not started for suites that do not need it.

## Evidence

Filled at landing: what ran and where its output is.

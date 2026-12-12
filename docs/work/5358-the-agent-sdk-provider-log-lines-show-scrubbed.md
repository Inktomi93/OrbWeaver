---
kind: work
status: open
updated: 2026-12-12
priority: P3
challenge: C
scores: 1,1,1,1,1
area: security
plan: typed-enforcers
---

# The agent-sdk provider log lines show scrubbed runtime words

## What

Add a reader test over the composed agent-sdk turn's `provider.error`, `provider.turn`, `provider.refusal`, `provider.drift`, `provider.leak`, `provider.compaction` and `provider.rate_limit` lines, with a runtime stub that echoes the connection key in each word. Source: `reports/lanes/2026-12-12-sl25-log-field-values.md`.

## Why

5347 made these fields scrubbed by type, but no runtime test reads the lines.

## Done when

Each line's field is read and lacks the key, and a positive control asserts the runtime's own words arrive.

## Evidence

Filled at landing: what ran and where its output is.

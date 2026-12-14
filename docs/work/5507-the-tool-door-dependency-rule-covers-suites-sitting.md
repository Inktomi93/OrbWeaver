---
kind: tooling
status: open
updated: 2026-12-14
priority: P3
challenge: B
scores: 2,1,1,1,1
area: tooling
plan: unwired-tool
---

# The tool-door dependency rule covers suites sitting directly in tests/tooling

## What

`depcruise-tool-doors.config.ts` matches only `^tests/tooling/[^/]+/`, so a suite directly in `tests/tooling` is never checked for reaching a tool past its index (deja:97933d8c-900f-4f62-977c-25fff656bf66). Widened, it finds edges into snap, eslint, motion-audit, generated-files, ui-facts, cache-check, doc, cpu-profile, dev, seed, bug-reports and plugin-author-showcase. Repoint each through its tool's index, with 5476, 5479 and 5473 as each tool moves, then widen the rule.

## Why

A suite that reaches a tool's internals pins its layout and keeps test-only exports alive.

## Done when

The rule matches every suite under `tests/tooling`, it is on at zero, and it refuses a planted deep import.

## Evidence

Filled at landing: what ran and where its output is.

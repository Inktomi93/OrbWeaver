---
kind: work
status: doing
updated: 2026-12-02
priority: P3
challenge: C
scores: 1,1,1,1,1
area: tests
lane: checker-door
plan: buddy
---

# The checker's deadline, abort and listener cleanup are unasserted

## What

Add cases for a checker that never answers (CHECK_DEADLINE_MS, exit 124), a signal already aborted before the send, a malformed frame from the child, and a normal end that leaves no armed deadline or listener (fake timers prove no second stop after the return). Survivor sites: packages/workbench/src/check-command.ts:77:19, 78:27, 78:45, 90:7, 91:5, 96:3, 97:30, 99:118; no-coverage 77:44, 90:23, 99:50.

## Why

Twelve survivors/no-coverage: stop() replaces the outcome once, and the deadline timer and abort listener are cleared on every path, but the suite only exercises a compile that answers before either fires, so a leak or a second stop is unproven.

## Done when

The reachable sites are killed (the deadline and the no-verdict fallback), and the once-only equivalences are recorded; the malformed-framing and heap guards move to the checker-seam item, where an injected verdict source can drive them.

## Evidence

Filled at landing: what ran and where its output is.

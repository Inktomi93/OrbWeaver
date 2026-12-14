---
kind: tooling
status: open
updated: 2026-12-14
priority: P2
challenge: B
scores: 2,0,1,1,2
area: tooling
plan: test-foundation
---

# The tool-door checks gate at zero

## What

Once every tranche above has landed: move rule `tooling-tests-via-index` from depcruise-tool-doors.config.ts into .dependency-cruiser.ts, delete that file and the `depcruise:tools` script, and run `pnpm knip:tools` wherever `pnpm knip:prod` runs.

## Why

5469's done line: both checks hold at zero as gates, not as side commands.

## Done when

`pnpm depcruise` holds the rule at zero, the check runs knip:tools and it is clean, and 5469 closes with this item.

## Evidence

Filled at landing: what ran and where its output is.

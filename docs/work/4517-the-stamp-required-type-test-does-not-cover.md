---
kind: work
status: open
updated: 2026-12-02
priority: P2
challenge: A
scores: 1,2,2,2,2
area: tests
plan: buddy
---

# The stamp-required type test does not cover the tables whose defaults were removed

## What

`tests/db/schema/stamp-columns-required.test-d.ts:11-19` pins seven tables (workloads, messages, dailyStats, chatParticipants, embedSpaceState, assets, sessions). The rebuild removed the SQL stamp defaults from `automation_rules`, `agent_grants`, `notifications`, `buddy_drawn_sheets` and `workload_schedules`, and none of them is asserted, so re-adding a default to any of those columns compiles clean and the guard stays green.

## Why

The guard is the only thing that keeps a stamp required at the type level. A default re-added by hand or by a generator turns a missing timestamp into a silent wall-clock value, which is the failure the whole rule 9 change exists to prevent.

## Done when

Every table whose stamp default the rebuild removed is in the type test, one line per stamp name, and the negative case proves an insert that leaves the stamp out does not compile for at least one of them.

## Evidence

Filled at landing: what ran and where its output is.

---
kind: work
status: open
updated: 2026-11-29
priority: P2
challenge: B
area: testing
plan: test-foundation
---

# The test corpus records the buddy notification kinds from real producers

## What

Have the corpus seeder produce one row of each buddy notification kind from real producers: a scripted buddy edge plus real builds through the composed root, per the harness plan in `.claude/worktrees/agent-a26f1eaa7ca0fc6ed/reports/lanes/2026-11-29-cb-buddy14b.md`, with no new door and no written-rows bypass.

## Why

The buddy notification kinds are in `NOTIFICATION_TYPES`, but the corpus has no row of them, so `tests/support/node/corpus-notifications.int.test.ts` fails its type-set check.

## Done when

The corpus republishes with a row of each buddy kind made by its producer, and the corpus notifications suite passes.

## Evidence

Filled at landing: what ran and where its output is.

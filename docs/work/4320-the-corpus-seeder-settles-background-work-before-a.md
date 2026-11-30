---
kind: bug
status: open
updated: 2026-11-29
priority: P1
challenge: B
area: testing
plan: buddy
---

# The corpus seeder settles background work before a stream attach on the buddy tree

## What

Make the corpus seeder await `root.settleBackground()` before the stream attach that the buddy train's seeding path now reaches, so `scripts/corpus-fixture.ts publish` completes on the combined buddy tree.

## Why

On the buddy train tree, corpus publish fails with "stream.attach started while detached work from this root was still running, so its seeded ids would follow timing", which blocks the corpus republish the train needs.

## Done when

`pnpm exec node scripts/corpus-fixture.ts publish <dir>` succeeds on the buddy train tree twice with identical output, and the corpus suites pass.

## Evidence

Filled at landing: what ran and where its output is.

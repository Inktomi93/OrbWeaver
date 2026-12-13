---
kind: bug
status: open
updated: 2026-12-13
priority: P3
challenge: B
scores: 1,2,1,1,1
area: db
---

# The rpg checkpoint foreign key resolves drizzle's deprecated overload, and the whole-tree lint misses it

## What

`pnpm lint:eslint packages/db/src/schema/rpg.ts` on main reports `@typescript-eslint/no-deprecated` on the `foreignKey` call that builds `rpg_checkpoints_snapshot_fk`, although the call already uses the object syntax the deprecation message asks for; the type resolves the deprecated overload, likely through the chained `.onDelete`. `pnpm lint:eslint:parts` passed on the same tree, so the packages part's program resolves the call differently from a single-file run. Found by the cb-p23-tools lane.

## Why

A deprecated drizzle overload breaks on the next drizzle major, and a whole-tree lint that disagrees with a single-file lint hides reds from pre-push and CI.

## Done when

The single-file lint of `packages/db/src/schema/rpg.ts` is clean with the generated migration unchanged (`drizzle-kit check` and `generate` show no diff), and the cause of the parts run missing it is named and fixed, with the same verdict from both runs.

## Evidence

Filled at landing: what ran and where its output is.

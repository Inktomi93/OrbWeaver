---
kind: tooling
status: open
updated: 2026-12-05
priority: P2
challenge: B
scores: 1,1,2,1,1
area: tooling
---

# Migration generation copies only existing columns and formats its own output

## What

drizzle-kit rebuilds a SQLite table when a CHECK changes, and its `INSERT ... SELECT` copies every column of the new table, including a column the same migration adds, so the migration fails with no such column; the patch at `patches/drizzle-kit@0.31.11.patch` fixes types only. The generated `meta/` snapshot and journal also fail Biome on every generate. Extend the drizzle-kit patch so a rebuild copies only the columns the previous snapshot holds, and add one `pnpm db:generate <name>` script that runs the generator, formats `packages/db/src/migrations/meta/` with Biome and runs the migration tests. Point `.claude/rules/db.md` and the orchestrator's migration step at that command.

## Why

Migration 0047 hit both: the rebuild copied the new `token_provenance` column from the old table, and the snapshot needed a hand format before the commit hook passed. Every column added beside a CHECK change repeats it.

## Done when

A fixture schema change that adds a column and a CHECK generates a rebuild whose copy omits the new column, and its migration applies on a populated database; `pnpm db:generate` leaves `meta/` passing Biome with no hand step; the db rule names the command.

## Evidence

Filled at landing: what ran and where its output is.

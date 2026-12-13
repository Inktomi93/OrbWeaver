---
kind: tooling
status: open
updated: 2026-12-13
priority: P2
challenge: A
scores: 2,2,1,2,2
plan: package-and-domain-layering
---

# Every rule that guards the database schema covers the buddy schema too

## What

Owner (deja:53a51efa-f1a9-4ba1-b5f4-e18167c87fd4), narrowed: rules and tables that name the main schema home as a literal (`packages/db/src/schema`) read `DB_SCHEMA_HOMES` or `DB_SCHEMA_SOURCES` from `tooling/src/floor/shared-facts/source-globs.ts`, which lists both the main schema and `packages/db/src/buddy/schema.ts`. Other dependency-cruiser path regexes stay hand-written. If a census finds no such literal, the item closes as unneeded.

## Why

A hardcoded schema path leaves the buddy workspace database unguarded.

## Done when

No rule outside shared-facts spells a schema home as a literal, and a planted case shows each schema guard refusing on the buddy schema too.

## Evidence

Closed as unneeded on main `e8ea9222f2`. `rg` for `packages/db/src/schema` and for `src/schema` path spellings over `.dependency-cruiser.ts`, `eslint.config.ts`, `knip.ts`, `tooling/src/eslint`, `tooling/src/floor` and `tooling/src/generated-files` finds no schema-home literal outside `tooling/src/floor/shared-facts/source-globs.ts`. The one schema path in a rule, `${DB}schema/embeddings` in `.dependency-cruiser.ts`, names a single main-schema file the buddy schema has no counterpart for. `eslint.config.ts`, `tooling/src/unwired/graph/columns.ts`, `tooling/src/unwired/drizzle-rows.ts` and `tooling/src/codemods/text-column-strips-nul/workflow.ts` already read the shared lists. The other hits are prose and unwired ledger keys, not rules.

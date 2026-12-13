---
kind: tooling
status: open
updated: 2026-12-13
priority: P2
challenge: A
scores: 2,2,1,2,2
plan: package-and-domain-layering
---

# Rules read the derived package and schema lists instead of naming packages by hand

## What

Owner: "instead of hardcoding packages we use the derived package list we already have in one place" (deja:53a51efa-f1a9-4ba1-b5f4-e18167c87fd4). Every rule or table in `.dependency-cruiser.ts`, `eslint.config.ts`, `tooling/src/eslint/`, knip and the floor that names a workspace package or a database schema home by literal path reads it from the one shared list instead: `DB_SCHEMA_HOMES` and `DB_SCHEMA_SOURCES` in `tooling/src/floor/shared-facts/source-globs.ts` for schema, which already hold both the main and buddy schema, and the shared workspace package list for packages. A hardcoded `packages/db/src/schema` path today misses the buddy database.

## Why

A hand-typed list goes stale when a package or a second database appears; the buddy workspace database is the live case.

## Done when

No rule or table spells a package root or schema home as a literal outside the shared-facts lists; a census (rg plus ast-grep over the config files) reads zero; a planted rule case shows the buddy schema is guarded wherever the main schema is.

## Evidence

Filled at landing: what ran and where its output is.

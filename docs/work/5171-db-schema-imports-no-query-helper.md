---
kind: work
status: open
updated: 2026-12-11
priority: P3
challenge: C
scores: 1,0,1,1,1
area: db
plan: package-and-domain-layering
---

# Db schema imports no query helper

## What

Move `packages/db/src/query/check-list.ts` beside `custom-types/`, repoint the schema importers and `buddy/schema.ts`, and add a rule that schema sits below query. Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B7.

## Why

A schema-building helper filed in `query/` makes `schema` and `query` import each other at run time.

## Done when

No schema or buddy file imports `query/`, and the rule passes.

## Evidence

Filled at landing: what ran and where its output is.

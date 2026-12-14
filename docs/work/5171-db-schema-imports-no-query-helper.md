---
kind: work
status: doing
updated: 2026-12-14
priority: P3
challenge: C
scores: 1,0,1,1,1
area: db
lane: wt/agent-a0a92e1632dc819a9
plan: package-and-domain-layering
---

# Db schema imports no query helper

## What

Owner confirmed the db order (deja:97933d8c-900f-4f62-977c-25fff656bf66): move `packages/db/src/query/check-list.ts` and `query/foreign-key.ts` into `custom-types/`, repoint the schema importers and `buddy/schema.ts`, then hold the order, lowest first, `custom-types` < `schema`, `buddy` < `client/driver` < `query` < `client` outside `driver/` < `tenancy` < `index.ts`, `migrations`, in a db tiers table in shared facts, generating one rule per band plus a db folder-cycle rule. Also fix the type-only upward reads: `query/` files into `client/index.ts` (`asset-kinds`, `chat-visibility`, `fetch-owned`, `insert-json`) and `client/wiring.ts` forwarding `tenancy` types. Measured sites: the cake lane's `cbcake-dependency-cake.md`, section C. Evidence: `reports/code-reviewer/2026-12-09-dependency-layering-audit.md`, B7.

## Why

A schema-building helper filed in `query/` makes `schema` and `query` import each other at run time.

## Done when

No schema or buddy file imports `query/`, the generated db band rules and `folder-cycle-db` are on at zero, and each refuses a planted upward edge.

## Evidence

Filled at landing: what ran and where its output is.

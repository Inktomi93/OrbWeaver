---
kind: tooling
status: doing
updated: 2026-12-02
priority: P2
challenge: C
scores: 1,1,0,1,1
area: db
lane: buddy-chain-guard
plan: buddy
---

# A freshly migrated buddy database matches the buddy schema

## What

The buddy baseline migration shipped without `buddy_snapshots.kind` while the schema had it, and every suite stayed green because the harnesses build the buddy database from the schema, not from `packages/db/src/buddy/migrations`. Main's chain has `tests/db/migrations/schema-snapshot.int.test.ts`; the buddy chain has no equivalent.

## Why

A missing buddy migration breaks every familiar session on a real install while CI stays green.

## Done when

A db test migrates a fresh buddy database through its own chain and compares it with the buddy schema, red when a schema column has no migration.

## Evidence

Filled at landing: what ran and where its output is.

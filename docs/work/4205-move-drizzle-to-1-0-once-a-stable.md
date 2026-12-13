---
kind: work
status: blocked
updated: 2026-12-13
priority: P3
challenge: S
scores: 3,2,2,2,3
area: db
blocked: owner
plan: major-dep-upgrades
---

# Move Drizzle to 1.0 once a stable release ships

## What

Drizzle 1.0 RC changes the table-config shape (tenancy/index.ts), relations() to defineRelations, drizzle-kit's API and snapshot format, integer sql fields without mapWith decoding as bigint on node-sqlite, and the migration folder format (one timestamped folder per migration, an ALTER of \_\_drizzle_migrations on every user db); both repo patches must be rewritten across every dialect; its node-sqlite driver lacks batch, rowsAffected, result-code names, BEGIN IMMEDIATE, the value contract and a wrap seam, which the house node:sqlite driver keeps.

## Why

1.0 replaces the house driver with an upstream one only once the RC churn stops and its driver covers what ours needs.

## Done when

On a stable 1.0, the house driver is replaced or kept with a reason, the type and bigint changes are made, the migration folders are converted with the per-db journal change proven on a prod copy, both patches are rewritten or dropped, and the db and server suites pass.

## Evidence

Filled at landing: what ran and where its output is.

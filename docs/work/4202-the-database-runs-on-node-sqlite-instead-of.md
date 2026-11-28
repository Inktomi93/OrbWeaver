---
kind: work
status: doing
updated: 2026-11-28
priority: P2
challenge: A
area: db
lane: wt/agent-af2ded66d01375ccd
---

# The database runs on node:sqlite instead of libSQL

## What

@orb/db opens SQLite through @libsql/client and a patched libsql native addon; Node's built-in node:sqlite bundles SQLite, registers SQL functions and loads extensions, and libSQL's local driver already blocks the event loop on one connection, so the AVOID line in docs/law/Spine-TypeScript-and-Patterns.md rests on a premise that does not hold.

## Why

One fewer native dependency to patch and ship on every platform, with the same concurrency model.

## Done when

A design (Drizzle adapter, vector32 and vector_distance_cos with identical results on stored blobs, migration runner, existing databases) is approved, then @orb/db opens node:sqlite, the libSQL packages and their patch are removed, the Spine line and any ADR are amended, the prod database copy opens and passes quick_check and foreign_key_check, and the db, server, contracts and corpus suites pass.

## Evidence

Filled at landing: what ran and where its output is.

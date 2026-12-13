---
kind: work
status: open
updated: 2026-12-09
priority: P2
challenge: B
scores: 2,1,1,1,2
area: server
plan: package-and-domain-layering
---

# Admin's pure guards become their own base domain, apart from user management

## What

Split `packages/server/src/domain/guards/guard.ts` (`requireAdmin`, `requireOwner`, `isAdmin`, pure) into a base-tier domain that workloads, settings, share, connection and tool-use use, and leave user management (which uses sessions, character and embeddings, `packages/server/src/entry/compose/admin.ts`) as an aggregator. Move the tool-use and export builds out of `buildAdmin`. Evidence: `reports/scout/2026-12-09-domain-placement.md`.

## Why

One admin domain is both the lowest guard everyone uses and an aggregator over three domains, so no tier fits it.

## Done when

The guards domain imports no other domain's ops, user management sits in the aggregator tier, and the admin and guard suites pass.

## Evidence

Filled at landing: what ran and where its output is.

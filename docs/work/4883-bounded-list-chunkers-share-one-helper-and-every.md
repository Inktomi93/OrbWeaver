---
kind: work
status: open
updated: 2026-12-06
priority: P3
challenge: C
scores: 1,1,1,1,1
area: db
plan: model-facts
---

# Bounded-list chunkers share one helper and every user-sized list is chunked

## What

From the backup-restore lane (deja:46c4a72e-b143-4127-90fd-269d7193fc55): the 500-wide chunkers in asset refs, embeddings, the discovery backfill and distill restate what `chunkBoundValues` in `@orb/db/query` does; the room lists in `packages/server/src/domain/stats/persistence/retire-canon.ts` and `loadAssetKinds` bind lists sized by user data with no chunking; the client's `commonWrapper` in `packages/client/src/data/import-tree-plan.ts` is a second copy.

## Why

A list sized by user data that binds one variable per member fails past the SQLite limit, which is the defect that broke every full restore.

## Done when

Each named chunker calls `chunkBoundValues`; the retire-canon room lists and `loadAssetKinds` chunk, each with a case past the limit; one `commonWrapper` remains.

## Evidence

Filled at landing: what ran and where its output is.
